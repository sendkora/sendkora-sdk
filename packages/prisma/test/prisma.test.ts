import { describe, expect, test } from "bun:test";
import { createSendkora } from "@sendkora/core";
import { testProvider } from "@sendkora/core/test";
import { email, event, runStoreContract } from "@sendkora/core/testing";
import { type PrismaLike, prismaStore } from "../src/index.ts";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

// The columns of schema.prisma: a where on any other field is an adapter bug.
const COLUMNS = {
  email: [
    "id",
    "tenant",
    "from",
    "subject",
    "kind",
    "category",
    "tags",
    "status",
    "provider",
    "providerMessageId",
    "attempts",
    "error",
    "idempotencyKey",
    "createdAt",
  ],
  recipient: [
    "emailId",
    "address",
    "type",
    "status",
    "reason",
    "deliveredAt",
    "openedAt",
    "clickedAt",
    "bouncedAt",
    "complainedAt",
    "failedAt",
  ],
  event: [
    "dedupeKey",
    "emailId",
    "type",
    "provider",
    "recipient",
    "providerMessageId",
    "tenant",
    "occurredAt",
    "reason",
  ],
  suppression: ["id", "address", "tenant", "reason", "createdAt"],
  preference: ["id", "address", "tenant", "category", "subscribed", "updatedAt"],
} as const;
type Table = keyof typeof COLUMNS;

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
const conflict = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

/**
 * A stand-in for the generated client that understands only the query shapes the adapter
 * uses (equality, null, in, not, gte/lt, OR, recipients.some, orderBy, take, include) and behaves
 * like the database: unique keys raise P2002, `undefined` filters nothing, deleting an email
 * cascades to its recipients and events (onDelete: Cascade in schema.prisma).
 */
function fakePrisma(): PrismaLike {
  const rows: Record<Table, Row[]> = {
    email: [],
    recipient: [],
    event: [],
    suppression: [],
    preference: [],
  };
  const recipientsOf = (id: unknown) => rows.recipient.filter((row) => row.emailId === id);

  function matches(table: Table, row: Row, where: Where = {}): boolean {
    return Object.entries(where).every(([field, condition]) => {
      if (condition === undefined) return true;
      if (field === "OR") return (condition as Where[]).some((each) => matches(table, row, each));
      if (table === "email" && field === "recipients")
        return recipientsOf(row.id).some((each) =>
          matches("recipient", each, (condition as { some: Where }).some),
        );
      if (!(COLUMNS[table] as readonly string[]).includes(field))
        throw new Error(`unknown field ${table}.${field}`);
      const value = row[field] ?? null;
      if (condition === null || condition instanceof Date || typeof condition !== "object")
        return same(value, condition);
      return Object.entries(condition as Row).every(([operator, operand]) => {
        if (operator === "in") return (operand as unknown[]).some((each) => same(value, each));
        if (operator === "gte") return (value as Date) >= (operand as Date);
        if (operator === "not") return !same(value, operand);
        if (operator === "lt") return (value as Date) < (operand as Date);
        throw new Error(`unknown operator ${operator}`);
      });
    });
  }

  function read(
    table: Table,
    found: Row[],
    args: { orderBy?: unknown; take?: unknown; include?: Row },
  ) {
    const order = [args.orderBy ?? []].flat() as Record<string, "asc" | "desc">[];
    const sorted = [...found].sort((a, b) => {
      for (const each of order)
        for (const [field, direction] of Object.entries(each)) {
          const [x, y] = [a[field], b[field]] as [Date | string, Date | string];
          if (x < y) return direction === "asc" ? -1 : 1;
          if (x > y) return direction === "asc" ? 1 : -1;
        }
      return 0;
    });
    if (args.take !== undefined && (!Number.isInteger(args.take) || (args.take as number) <= 0))
      throw new Error("take must be a positive integer");
    const limited = args.take === undefined ? sorted : sorted.slice(0, args.take as number);
    for (const key of Object.keys(args.include ?? {}))
      if (table !== "email" || key !== "recipients") throw new Error(`unknown include ${key}`);
    return limited.map((row) =>
      structuredClone(
        args.include?.recipients ? { ...row, recipients: recipientsOf(row.id) } : row,
      ),
    );
  }

  function delegate(table: Table, unique: (row: Row, other: Row) => boolean) {
    const insert = (data: Row) => {
      if (rows[table].some((other) => unique(data, other))) throw conflict();
      const row = structuredClone(data);
      for (const column of Object.keys(row))
        if (!(COLUMNS[table] as readonly string[]).includes(column))
          throw new Error(`unknown column ${table}.${column}`);
      rows[table].push(row);
      return row;
    };
    return {
      async create({ data }: { data: Row }) {
        const { recipients, ...own } = data as Row & { recipients?: { create: Row[] } };
        const row = insert({
          ...own,
          ...(table === "suppression" ? { id: crypto.randomUUID(), createdAt: new Date() } : {}),
          ...(table === "preference" ? { id: crypto.randomUUID() } : {}),
        });
        for (const each of recipients?.create ?? []) recipient.insert({ ...each, emailId: row.id });
        return structuredClone(row);
      },
      async findUnique(args: { where: Where; include?: Row }) {
        return (
          read(
            table,
            rows[table].filter((row) => matches(table, row, args.where)),
            args,
          )[0] ?? null
        );
      },
      async findFirst(args: { where: Where; include?: Row; orderBy?: unknown }) {
        return (
          read(
            table,
            rows[table].filter((row) => matches(table, row, args.where)),
            args,
          )[0] ?? null
        );
      },
      async findMany(
        args: { where?: Where; include?: Row; orderBy?: unknown; take?: number } = {},
      ) {
        return read(
          table,
          rows[table].filter((row) => matches(table, row, args.where)),
          args,
        );
      },
      async update({
        where,
        data,
      }: {
        where: { emailId_address?: { emailId: string; address: string } } & Where;
        data: Row;
      }) {
        const { emailId_address: compound, ...plain } = where;
        const row = rows[table].find((each) => matches(table, each, compound ?? plain));
        if (!row) throw Object.assign(new Error("Record not found"), { code: "P2025" });
        Object.assign(row, structuredClone(data));
        return structuredClone(row);
      },
      async updateMany({ where, data }: { where: Where; data: Row }) {
        const found = rows[table].filter((row) => matches(table, row, where));
        for (const row of found) Object.assign(row, structuredClone(data));
        return { count: found.length };
      },
      async deleteMany({ where }: { where: Where }) {
        const gone = rows[table].filter((row) => matches(table, row, where));
        rows[table] = rows[table].filter((row) => !gone.includes(row));
        if (table === "email") {
          const ids = new Set(gone.map((row) => row.id));
          rows.recipient = rows.recipient.filter((row) => !ids.has(row.emailId));
          rows.event = rows.event.filter((row) => !ids.has(row.emailId));
        }
        return { count: gone.length };
      },
      insert,
    };
  }

  const recipient = delegate(
    "recipient",
    (a, b) => a.emailId === b.emailId && a.address === b.address,
  );
  return {
    sendkoraEmail: delegate("email", (a, b) => a.id === b.id),
    sendkoraRecipient: recipient,
    sendkoraEvent: delegate("event", (a, b) => a.dedupeKey === b.dedupeKey),
    // Like PostgreSQL: two NULL tenants are distinct, so app-wide rows are kept unique by the adapter.
    sendkoraSuppression: delegate(
      "suppression",
      (a, b) => a.address === b.address && a.tenant != null && a.tenant === b.tenant,
    ),
    sendkoraPreference: delegate(
      "preference",
      (a, b) =>
        a.address === b.address &&
        a.category === b.category &&
        a.tenant != null &&
        a.tenant === b.tenant,
    ),
  };
}

runStoreContract(() => prismaStore(fakePrisma()));

describe("prismaStore", () => {
  test("keeps one app-wide suppression per address", async () => {
    const store = prismaStore(fakePrisma());
    await store.suppress({ address: "b@y.io", reason: "bounced" });
    await store.suppress({ address: "B@y.io", reason: "complained" });
    expect((await store.recipient("b@y.io")).suppressions.map((each) => each.reason)).toEqual([
      "bounced",
    ]);
  });

  test("stores an event of an unknown email without its id (no dangling key)", async () => {
    const store = prismaStore(fakePrisma());
    expect((await store.applyEvent(event({ emailId: "nobody" }))).duplicate).toBe(false);
  });

  test("returns optional fields as absent, not null", async () => {
    const store = prismaStore(fakePrisma());
    const saved = email();
    await store.saveEmail(saved);
    const read = await store.emails.get(saved.id);
    expect(read && "tenant" in read).toBe(false);
    expect(read?.recipients[0] && "deliveredAt" in read.recipients[0]).toBe(false);
  });

  test("works under createSendkora with a webhook", async () => {
    const provider = testProvider({ webhookSecret: "s" });
    const mail = createSendkora({
      mode: "production",
      providers: [provider],
      routes: { transactional: { providers: ["test"] } },
      store: prismaStore(fakePrisma()),
    });
    const { data } = await mail.send({
      from: "a@x.io",
      to: ["b@y.io", "B@y.io"],
      cc: "b@y.io",
      subject: "S",
      text: "T",
    });
    const body = JSON.stringify([
      event({ emailId: data?.id as string, recipient: "b@y.io", type: "bounced" }),
    ]);
    const answer = await mail.webhooks.handle(
      new Request("https://app.test/webhooks/test", {
        method: "POST",
        headers: { authorization: "Bearer s" },
        body,
      }),
    );
    expect(answer.status).toBe(200);
    expect(await mail.store?.suppressed(["b@y.io"])).toEqual(["b@y.io"]);
  });
});

describe("prismaStore and custom providers", () => {
  test("stores an event that carries fields the schema does not know", async () => {
    const store = prismaStore(fakePrisma());
    const saved = email();
    await store.saveEmail(saved);
    const extra = { ...event({ emailId: saved.id }), raw: { anything: true } } as ReturnType<
      typeof event
    >;
    expect((await store.applyEvent(extra)).duplicate).toBe(false);
    expect((await store.emails.get(saved.id))?.events.map((each) => each.type)).toEqual([
      "delivered",
    ]);
  });
});

test("a later app-wide choice replaces every duplicate row", async () => {
  const prisma = fakePrisma();
  // What two concurrent first writes leave: NULL tenants pass the unique index.
  for (let i = 0; i < 2; i++)
    await prisma.sendkoraPreference.create({
      data: {
        address: "b@y.io",
        tenant: null,
        category: "news",
        subscribed: false,
        updatedAt: new Date(),
      },
    });
  const store = prismaStore(prisma);
  await store.setPreference({ address: "b@y.io", category: "news", subscribed: true });
  const rows = await store.preferences({ addresses: ["b@y.io"], category: "news" });
  expect(rows.map((each) => each.subscribed)).toEqual([true, true]);
});

for (const cut of ["sendkoraEmail", "sendkoraRecipient"] as const)
  test(`updateQueued made again after ${cut} failed leaves nothing queued`, async () => {
    const prisma = fakePrisma();
    const store = prismaStore(prisma);
    const saved = email({
      status: "queued",
      recipients: [{ address: "b@y.io", type: "to", status: "queued" }],
    });
    await store.saveEmail(saved);
    const { updateMany } = prisma[cut];
    prisma[cut].updateMany = async () => {
      prisma[cut].updateMany = updateMany;
      throw new Error("connection lost");
    };
    const result = { status: "failed", attempts: 3, error: "down" } as const;
    await expect(store.updateQueued(saved.id, result)).rejects.toThrow("connection lost");
    await store.updateQueued(saved.id, result);
    const read = await store.emails.get(saved.id);
    expect([read?.status, read?.recipients[0]?.status]).toEqual(["failed", "failed"]);
  });
