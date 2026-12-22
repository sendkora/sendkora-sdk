/*
 * The contract every Store passes (memory, Prisma, Drizzle, an app's own): run it from a
 * bun:test file with `runStoreContract(() => myStore())`.
 */
import { describe, expect, test } from "bun:test";
import type { Store, StoredEmail } from "./store.ts";
import type { NormalizedEvent } from "./types.ts";

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`);

export function email(overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id: crypto.randomUUID(),
    from: "a@x.io",
    subject: "Hello",
    kind: "transactional",
    tags: [],
    status: "sent",
    provider: "zeptomail",
    providerMessageId: crypto.randomUUID(),
    attempts: 1,
    createdAt: day("2026-12-01"),
    recipients: [{ address: "b@y.io", type: "to", status: "sent" }],
    ...overrides,
  };
}

export function event(overrides: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    type: "delivered",
    provider: "zeptomail",
    recipient: "b@y.io",
    occurredAt: day("2026-12-01"),
    dedupeKey: crypto.randomUUID(),
    ...overrides,
  };
}

export function runStoreContract(makeStore: () => Store) {
  describe("Store contract", () => {
    test("saves an email and reads it back with its timeline", async () => {
      const store = makeStore();
      const saved = email({ tags: [{ name: "flow", value: "signup" }], tenant: "t1" });
      await store.saveEmail(saved);
      await store.applyEvent(event({ emailId: saved.id }));
      const read = await store.emails.get(saved.id);
      expect(read?.subject).toBe("Hello");
      expect(read?.tenant).toBe("t1");
      expect(read?.tags).toEqual([{ name: "flow", value: "signup" }]);
      expect(read?.recipients[0]?.status).toBe("delivered");
      expect(read?.recipients[0]?.deliveredAt).toEqual(day("2026-12-01"));
      expect(read?.events.map((each) => each.type)).toEqual(["delivered"]);
      expect(await store.emails.get("missing")).toBeNull();
    });

    test("applies the same event once", async () => {
      const store = makeStore();
      const saved = email();
      await store.saveEmail(saved);
      const once = event({ emailId: saved.id, dedupeKey: "k1" });
      expect((await store.applyEvent(once)).duplicate).toBe(false);
      expect((await store.applyEvent(once)).duplicate).toBe(true);
      expect((await store.emails.get(saved.id))?.events).toHaveLength(1);
    });

    test("finds the email by the provider's message id", async () => {
      const store = makeStore();
      const saved = email({ providerMessageId: "pm-1", tenant: "t1" });
      await store.saveEmail(saved);
      const applied = await store.applyEvent(
        event({ providerMessageId: "pm-1", type: "bounced", reason: "mailbox full" }),
      );
      expect(applied.email?.id).toBe(saved.id);
      expect(applied.email?.tenant).toBe("t1");
      const recipient = (await store.emails.get(saved.id))?.recipients[0];
      expect(recipient?.status).toBe("bounced");
      expect(recipient?.reason).toBe("mailbox full");
    });

    test("keeps an event of an unknown email", async () => {
      const store = makeStore();
      expect(await store.applyEvent(event({ emailId: "nobody" }))).toEqual({
        duplicate: false,
        email: null,
      });
    });

    test("scopes suppressions: without a tenant for everyone, with one for it alone", async () => {
      const store = makeStore();
      await store.suppress({ address: "all@y.io", reason: "complained" });
      await store.suppress({ address: "t1@y.io", tenant: "t1", reason: "bounced" });
      await store.suppress({ address: "t1@y.io", tenant: "t1", reason: "bounced" });
      expect((await store.suppressed(["all@y.io", "t1@y.io", "ok@y.io"], "t1")).sort()).toEqual([
        "all@y.io",
        "t1@y.io",
      ]);
      expect(await store.suppressed(["all@y.io", "t1@y.io"], "t2")).toEqual(["all@y.io"]);
      expect(await store.suppressed(["t1@y.io"])).toEqual([]);
      await store.unsuppress("t1@y.io", "t1");
      expect(await store.suppressed(["t1@y.io"], "t1")).toEqual([]);
    });

    test("finds an idempotency key within its tenant", async () => {
      const store = makeStore();
      const saved = email({ idempotencyKey: "order-1", tenant: "t1" });
      await store.saveEmail(saved);
      expect((await store.findIdempotent("order-1", "t1"))?.id).toBe(saved.id);
      expect(await store.findIdempotent("order-1", "t2")).toBeNull();
      expect(await store.findIdempotent("order-2", "t1")).toBeNull();
    });

    test("finds the latest email of an idempotency key", async () => {
      const store = makeStore();
      const failed = email({ idempotencyKey: "k", status: "failed", createdAt: day("2026-12-01") });
      const retried = email({ idempotencyKey: "k", createdAt: day("2026-12-02") });
      await store.saveEmail(failed);
      await store.saveEmail(retried);
      expect((await store.findIdempotent("k"))?.id).toBe(retried.id);
    });

    test("never saves an email over another", async () => {
      const store = makeStore();
      const saved = email();
      await store.saveEmail(saved);
      const refused = await store.saveEmail({ ...saved, subject: "Other" }).then(
        () => false,
        () => true,
      );
      expect(refused).toBe(true);
      const read = await store.emails.get(saved.id);
      expect(read?.subject).toBe("Hello");
      expect(read?.recipients).toHaveLength(1);
    });

    test("updates an email still queued, and only that", async () => {
      const store = makeStore();
      const { provider: _p, providerMessageId: _m, ...base } = email();
      const queued: StoredEmail = {
        ...base,
        status: "queued",
        attempts: 0,
        recipients: [
          { address: "a@y.io", type: "to", status: "queued" },
          { address: "b@y.io", type: "cc", status: "queued" },
          { address: "c@y.io", type: "cc", status: "queued" },
        ],
      };
      await store.saveEmail(queued);
      expect((await store.emails.list({ status: "queued" })).map((each) => each.id)).toEqual([
        queued.id,
      ]);
      const range = { from: day("2026-12-01"), to: day("2026-12-31") };
      expect((await store.stats(range))[0]?.sent ?? 0).toBe(0);

      // A pass that failed: still queued, one recipient left out since.
      await store.updateQueued(queued.id, {
        status: "queued",
        attempts: 3,
        error: "down",
        skipped: [{ address: "c@y.io", reason: "suppressed" }],
      });
      const waiting = await store.emails.get(queued.id);
      expect(waiting).toMatchObject({ status: "queued", attempts: 3, error: "down" });

      // A webhook faster than the result: its status stays.
      await store.applyEvent(event({ emailId: queued.id, recipient: "b@y.io" }));
      await store.updateQueued(queued.id, {
        status: "sent",
        attempts: 4,
        provider: "zeptomail",
        providerMessageId: "pm-9",
      });
      const sent = await store.emails.get(queued.id);
      expect(sent).toMatchObject({
        status: "sent",
        attempts: 4,
        provider: "zeptomail",
        providerMessageId: "pm-9",
      });
      expect(sent && "error" in sent).toBe(false);
      const statuses = Object.fromEntries(
        (sent?.recipients ?? []).map((each) => [each.address, [each.status, each.reason]]),
      );
      expect(statuses).toEqual({
        "a@y.io": ["sent", undefined],
        "b@y.io": ["delivered", undefined],
        "c@y.io": ["skipped", "suppressed"],
      });

      // The last pass leaves one more out: the others receive the email.
      const last = { ...queued, id: "last-pass" };
      await store.saveEmail(last);
      await store.updateQueued(last.id, {
        status: "sent",
        attempts: 1,
        skipped: [{ address: "a@y.io", reason: "preference" }],
      });
      const partly = await store.emails.get(last.id);
      expect(partly?.recipients.find((each) => each.address === "a@y.io")).toMatchObject({
        status: "skipped",
        reason: "preference",
      });
      expect(partly?.recipients.filter((each) => each.status === "sent")).toHaveLength(2);

      await store.updateQueued(queued.id, { status: "failed", attempts: 9, error: "late" });
      expect(await store.emails.get(queued.id)).toMatchObject({ status: "sent", attempts: 4 });
      await store.updateQueued("missing", { status: "failed", attempts: 1 });
    });

    test("counts recipients by day and by tag", async () => {
      const store = makeStore();
      const first = email({
        createdAt: day("2026-12-01"),
        tags: [{ name: "flow", value: "signup" }],
        recipients: [
          { address: "a@y.io", type: "to", status: "sent" },
          { address: "b@y.io", type: "cc", status: "sent" },
          { address: "gone@y.io", type: "cc", status: "skipped", reason: "suppressed" },
        ],
      });
      const second = email({ createdAt: day("2026-12-02"), category: "billing" });
      const outside = email({ createdAt: day("2026-11-01") });
      for (const each of [first, second, outside]) await store.saveEmail(each);
      await store.applyEvent(event({ emailId: first.id, recipient: "a@y.io" }));
      await store.applyEvent(event({ emailId: first.id, recipient: "a@y.io", type: "opened" }));
      await store.applyEvent(event({ emailId: first.id, recipient: "b@y.io", type: "bounced" }));

      const range = { from: day("2026-12-01"), to: day("2026-12-31") };
      const all = await store.stats(range);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ key: "all", sent: 3, delivered: 1, bounced: 1, opened: 1 });
      expect(all[0]?.deliveryRate).toBe(0.3333);

      const byDay = await store.stats({ ...range, groupBy: "day" });
      expect(byDay.map((row) => [row.key, row.sent])).toEqual([
        ["2026-12-01", 2],
        ["2026-12-02", 1],
      ]);
      const byTag = await store.stats({ ...range, groupBy: "tag" });
      expect(byTag.map((row) => [row.key, row.sent])).toEqual([["flow:signup", 2]]);
      const byCategory = await store.stats({ ...range, groupBy: "category" });
      expect(byCategory.map((row) => row.key)).toEqual(["billing", "none"]);
    });

    test("lists emails, failures and a recipient's history", async () => {
      const store = makeStore();
      const older = email({ createdAt: day("2026-12-01") });
      const failed = email({ createdAt: day("2026-12-02"), status: "failed", error: "rejected" });
      const otherTenant = email({ createdAt: day("2026-12-03"), tenant: "t2" });
      for (const each of [older, failed, otherTenant]) await store.saveEmail(each);
      expect((await store.emails.list()).map((each) => each.id)).toEqual([
        otherTenant.id,
        failed.id,
        older.id,
      ]);
      expect((await store.emails.list({ limit: 1 })).map((each) => each.id)).toEqual([
        otherTenant.id,
      ]);
      expect((await store.emails.list({ status: "failed" })).map((each) => each.id)).toEqual([
        failed.id,
      ]);
      expect((await store.emails.list({ tenant: "t2" })).map((each) => each.id)).toEqual([
        otherTenant.id,
      ]);
      expect((await store.failures()).map((each) => each.id)).toEqual([failed.id]);

      await store.suppress({ address: "b@y.io", reason: "bounced" });
      const history = await store.recipient("B@Y.io");
      expect(history.emails).toHaveLength(3);
      expect(history.suppressions.map((each) => each.reason)).toEqual(["bounced"]);
    });

    test("keeps one preference per address, tenant and category", async () => {
      const store = makeStore();
      await store.setPreference({ address: "B@y.io", category: "news", subscribed: true });
      await store.setPreference({ address: "b@y.io", category: "news", subscribed: false });
      await store.setPreference({
        address: "b@y.io",
        tenant: "t1",
        category: "news",
        subscribed: true,
      });
      await store.setPreference({ address: "b@y.io", category: "digest", subscribed: true });
      await store.setPreference({ address: "c@y.io", category: "news", subscribed: false });

      const appWide = await store.preferences({ addresses: ["b@y.io"], category: "news" });
      expect(appWide.map((row) => [row.address, row.tenant, row.subscribed])).toEqual([
        ["b@y.io", undefined, false],
      ]);
      expect(appWide[0]?.updatedAt).toBeInstanceOf(Date);
      const forTenant = await store.preferences({
        addresses: ["b@y.io", "c@y.io"],
        category: "news",
        tenant: "t1",
      });
      expect(
        forTenant.map((row) => `${row.address}:${row.tenant ?? "-"}:${row.subscribed}`).sort(),
      ).toEqual(["b@y.io:-:false", "b@y.io:t1:true", "c@y.io:-:false"]);
      const every = await store.preferences({ addresses: ["B@Y.io"] });
      expect(every.map((row) => row.category).sort()).toEqual(["digest", "news"]);
      expect(await store.preferences({ addresses: [] })).toEqual([]);

      const history = await store.recipient("b@y.io");
      expect(history.preferences).toHaveLength(3);
      expect((await store.recipient("b@y.io", "t2")).preferences).toHaveLength(2);
    });

    test("purges old emails and events, never suppressions nor queued emails", async () => {
      const store = makeStore();
      const waiting = email({ createdAt: day("2026-10-01"), status: "queued" });
      await store.saveEmail(waiting);
      const old = email({ createdAt: day("2026-10-01") });
      const recent = email({ createdAt: day("2026-12-01") });
      await store.saveEmail(old);
      await store.saveEmail(recent);
      await store.applyEvent(event({ emailId: old.id, occurredAt: day("2026-10-01") }));
      await store.suppress({ address: "b@y.io", reason: "bounced" });
      await store.setPreference({ address: "b@y.io", category: "news", subscribed: false });
      expect(await store.purge(day("2026-11-01"))).toBe(1);
      expect(await store.preferences({ addresses: ["b@y.io"] })).toHaveLength(1);
      expect(await store.emails.get(old.id)).toBeNull();
      expect((await store.emails.get(waiting.id))?.recipients).toHaveLength(1);
      expect(await store.emails.get(recent.id)).not.toBeNull();
      expect(await store.suppressed(["b@y.io"])).toEqual(["b@y.io"]);
    });
  });
}
