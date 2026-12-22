import { expect, test } from "bun:test";
import { memoryStore } from "../src/memory.ts";
import { email, runStoreContract } from "../src/testing.ts";

runStoreContract(memoryStore);

test("two emails of one key in the same millisecond: the latest is the one saved last", async () => {
  const store = memoryStore();
  const createdAt = new Date();
  await store.saveEmail(email({ id: "1", idempotencyKey: "k", status: "failed", createdAt }));
  await store.saveEmail(email({ id: "2", idempotencyKey: "k", createdAt }));
  expect((await store.findIdempotent("k"))?.id).toBe("2");
});
