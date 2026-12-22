import { describe, expect, test } from "bun:test";
import { createSendkora, type Store } from "@sendkora/core";
import { testProvider } from "@sendkora/core/test";
import { email, event, runStoreContract } from "@sendkora/core/testing";

/** A Store whose database is still being created: every call waits for it. */
function later(ready: Promise<Store>): Store {
  const call =
    (pick: (store: Store) => (...args: never[]) => Promise<unknown>) =>
    async (...args: never[]) =>
      pick(await ready)(...args);
  return {
    saveEmail: call((s) => s.saveEmail),
    updateQueued: call((s) => s.updateQueued),
    findIdempotent: call((s) => s.findIdempotent),
    applyEvent: call((s) => s.applyEvent),
    suppressed: call((s) => s.suppressed),
    suppress: call((s) => s.suppress),
    unsuppress: call((s) => s.unsuppress),
    preferences: call((s) => s.preferences),
    setPreference: call((s) => s.setPreference),
    stats: call((s) => s.stats),
    emails: { list: call((s) => s.emails.list), get: call((s) => s.emails.get) },
    failures: call((s) => s.failures),
    recipient: call((s) => s.recipient),
    purge: call((s) => s.purge),
  } as Store;
}

/** The shared contract, plus what a real database adds: NULL tenants, extra fields, failed inserts. */
export function runDrizzleChecks(name: string, makeStore: () => Promise<Store>) {
  describe(name, () => {
    // runStoreContract takes a sync factory; the database behind it is created asynchronously.
    runStoreContract(() => later(makeStore()));

    test("keeps one app-wide suppression per address", async () => {
      const store = await makeStore();
      await store.suppress({ address: "b@y.io", reason: "bounced" });
      await store.suppress({ address: "B@y.io", reason: "complained" });
      const { suppressions } = await store.recipient("b@y.io");
      expect(suppressions.map((each) => each.reason)).toEqual(["bounced"]);
    });

    test("stores an event of an unknown email without its id (no dangling key)", async () => {
      const store = await makeStore();
      expect((await store.applyEvent(event({ emailId: "nobody" }))).duplicate).toBe(false);
    });

    test("returns optional fields as absent, not null", async () => {
      const store = await makeStore();
      const saved = email();
      await store.saveEmail(saved);
      const read = await store.emails.get(saved.id);
      expect(read && "tenant" in read).toBe(false);
      expect(read?.recipients[0] && "deliveredAt" in read.recipients[0]).toBe(false);
    });

    test("stores an event that carries fields the schema does not know", async () => {
      const store = await makeStore();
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

    test("leaves no email behind when its recipients cannot be saved", async () => {
      const store = await makeStore();
      const saved = email();
      const twice = { ...saved, recipients: [...saved.recipients, ...saved.recipients] };
      // Not `rejects.toThrow()`: inspecting a mysql2 error, which holds its connection, never ends.
      const failed = await store.saveEmail(twice).then(
        () => false,
        () => true,
      );
      expect(failed).toBe(true);
      expect(await store.emails.get(saved.id)).toBeNull();
    });

    test("works under createSendkora with a webhook", async () => {
      const provider = testProvider({ webhookSecret: "s" });
      const mail = createSendkora({
        mode: "production",
        providers: [provider],
        routes: { transactional: { providers: ["test"] } },
        store: await makeStore(),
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
}
