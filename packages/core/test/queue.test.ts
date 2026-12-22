import { describe, expect, test } from "bun:test";
import { createSendkora, type SendkoraOptions } from "../src/client.ts";
import { memoryStore } from "../src/memory.ts";
import type { SendInput } from "../src/message.ts";
import { testProvider } from "../src/providers/test.ts";
import type { Queue, SendJob } from "../src/queue.ts";
import { ProviderError } from "../src/types.ts";

const valid: SendInput = { from: "a@x.io", to: "b@y.io", subject: "S", text: "T" };
const down = () => new ProviderError("down", "503 from the provider", true);
const refused = () => new ProviderError("refused", "401 bad key", false);

/** A queue in memory with the two promises Sendkora relies on: JSON in and out, one job per id. */
function memoryQueue() {
  const seen = new Set<string>();
  const jobs: { job: SendJob; id: string; delaySeconds: number }[] = [];
  const queue: Queue = {
    async add(job, options) {
      if (seen.has(options.id)) return;
      seen.add(options.id);
      jobs.push({ job: JSON.parse(JSON.stringify(job)), ...options });
    },
  };
  return { queue, jobs };
}

function setup(options: Partial<SendkoraOptions> = {}, provider = testProvider()) {
  const { queue, jobs } = memoryQueue();
  const store = memoryStore();
  const warnings: string[] = [];
  const mail = createSendkora({
    mode: "production",
    providers: [provider],
    routes: {
      transactional: { providers: [provider.name] },
      marketing: { providers: [provider.name] },
    },
    retryDelays: [0],
    store,
    queue,
    logger: { warn: (message) => warnings.push(message) },
    ...options,
  });
  /** What a worker does: takes the next job. */
  const work = async () => {
    const next = jobs.shift();
    if (!next) throw new Error("no job");
    await mail.processJob(next.job);
    return next;
  };
  return { provider, store, mail, jobs, work, warnings };
}

describe("send with a queue", () => {
  test("answers queued, then the worker sends", async () => {
    const { provider, store, mail, jobs, work } = setup();
    const { data } = await mail.send({ ...valid, cc: "c@y.io", category: "auth" });
    const id = data?.id as string;
    expect(data).toEqual({ id, status: "queued", skipped: [] });
    expect(provider.sent).toHaveLength(0);
    const waiting = await store.emails.get(id);
    expect(waiting?.status).toBe("queued");
    expect(waiting?.recipients.map((each) => each.status)).toEqual(["queued", "queued"]);
    expect(jobs[0]).toMatchObject({ id, delaySeconds: 0 });

    await work();
    expect(provider.sent.map((each) => each.id)).toEqual([id]);
    const sent = await store.emails.get(id);
    expect(sent).toMatchObject({ status: "sent", provider: "test", attempts: 1, category: "auth" });
    expect(sent?.providerMessageId).toStartWith("test-");
    expect(sent?.recipients.map((each) => each.status)).toEqual(["sent", "sent"]);
    expect(jobs).toHaveLength(0);
  });

  test("carries attachments through JSON, byte for byte", async () => {
    const { provider, mail, work } = setup();
    const content = new Uint8Array([0, 255, 128, 10, 13]);
    await mail.send({
      ...valid,
      attachments: [{ filename: "a.bin", content, contentType: "application/x-a" }],
    });
    await work();
    expect(provider.sent[0]?.attachments).toEqual([
      { filename: "a.bin", content, contentType: "application/x-a" },
    ]);
  });

  test("tries again later when every provider is down, then sends", async () => {
    let up = false;
    const { provider, store, mail, jobs, work } = setup(
      {},
      testProvider({ fail: () => (up ? undefined : down()) }),
    );
    const { data } = await mail.send(valid);
    const id = data?.id as string;
    await work();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.delaySeconds).toBe(60);
    expect(jobs[0]?.id).not.toBe(id);
    expect(jobs[0]?.id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(await store.emails.get(id)).toMatchObject({
      status: "queued",
      attempts: 2,
      error: "503 from the provider",
    });

    up = true;
    await work();
    expect(provider.sent).toHaveLength(1);
    const sent = await store.emails.get(id);
    expect(sent).toMatchObject({ status: "sent", attempts: 3 });
    expect(sent && "error" in sent).toBe(false);
  });

  test("gives up after the last delay, records the failure and says so", async () => {
    const { store, mail, jobs, work, warnings } = setup({}, testProvider({ fail: down }));
    const { data } = await mail.send(valid);
    const delays: number[] = [];
    while (jobs.length) delays.push((await work()).delaySeconds);
    expect(delays).toEqual([0, 60, 300, 1800, 7200]);
    const failed = await store.emails.get(data?.id as string);
    expect(failed).toMatchObject({ status: "failed", attempts: 10 });
    expect(failed?.recipients[0]?.status).toBe("failed");
    expect(warnings.join()).toContain(data?.id as string);
  });

  test("does not try again when every provider refuses for good", async () => {
    const { store, mail, jobs, work } = setup({}, testProvider({ fail: refused }));
    const { data } = await mail.send(valid);
    await work();
    expect(jobs).toHaveLength(0);
    expect((await store.emails.get(data?.id as string))?.status).toBe("failed");
  });

  test("fails at once when no provider of the route can send the email", async () => {
    const { store, mail, jobs } = setup({}, testProvider({ capabilities: { attachments: false } }));
    const { error } = await mail.send({
      ...valid,
      attachments: [{ filename: "a.txt", content: "YQ==" }],
    });
    expect(error?.name).toBe("no_provider");
    expect(jobs).toHaveLength(0);
    expect(await store.failures()).toHaveLength(1);
  });

  test("a job delivered twice sends once", async () => {
    const { provider, mail, jobs } = setup();
    await mail.send(valid);
    const job = jobs[0]?.job as SendJob;
    await mail.processJob(job);
    await mail.processJob(job);
    expect(provider.sent).toHaveLength(1);
  });

  test("a job of an earlier pass delivered again does nothing", async () => {
    const { provider, mail, jobs } = setup({}, testProvider({ fail: down }));
    await mail.send(valid);
    const job = jobs[0]?.job as SendJob;
    await mail.processJob(job);
    const planned = jobs.length;
    await mail.processJob(job);
    expect(jobs).toHaveLength(planned);
    expect(provider.sent).toHaveLength(0);
  });

  test("a job whose email is not in this store goes back to the queue, with a warning", async () => {
    const { mail, jobs } = setup();
    const { data } = await mail.send(valid);
    const other = setup(); // another app on the same queue, or a database copy that is late
    await expect(other.mail.processJob(jobs[0]?.job as SendJob)).rejects.toThrow(
      "not in the store",
    );
    expect(other.provider.sent).toHaveLength(0);
    expect(other.warnings.join()).toContain(data?.id as string);
  });

  test("a pass made twice, with another number of tries, still leads to the email", async () => {
    let first: ProviderError | undefined = refused();
    let up = false;
    const a = testProvider({ name: "a", fail: () => (up ? undefined : (first ?? down())) });
    const b = testProvider({ name: "b", fail: () => (up ? undefined : down()) });
    const { mail, store, jobs, work } = setup({
      providers: [a, b],
      routes: { transactional: { providers: ["a", "b"] } },
    });
    const { data } = await mail.send(valid);
    const again = jobs[0]?.job as SendJob;
    const { updateQueued } = store;
    store.updateQueued = async () => {
      throw new Error("database down");
    };
    await expect(work()).rejects.toThrow("database down"); // 3 tries, planned but not recorded
    store.updateQueued = updateQueued;
    first = undefined;
    await mail.processJob(again); // delivered again: 4 tries
    up = true;
    while (jobs.length) await work();
    expect(a.sent.length + b.sent.length).toBe(1);
    expect((await store.emails.get(data?.id as string))?.status).toBe("sent");
  });
});

describe("what changed while the email waited", () => {
  const preferences = {
    categories: [{ id: "news", kind: "marketing" as const }],
    unsubscribeUrl: "https://app.test/unsubscribe",
    secret: "s".repeat(32),
  };

  test("someone who unsubscribed since is left out", async () => {
    const { provider, store, mail, work } = setup({ preferences });
    const { data } = await mail.send({ ...valid, category: "news" });
    await store.setPreference({ address: "b@y.io", category: "news", subscribed: false });
    await work();
    expect(provider.sent).toHaveLength(0);
    const email = await store.emails.get(data?.id as string);
    expect(email?.status).toBe("skipped");
    expect(email?.recipients[0]).toMatchObject({ status: "skipped", reason: "preference" });
  });

  test("an address suppressed since is left out, the others receive it", async () => {
    const { provider, store, mail, work } = setup();
    const { data } = await mail.send({ ...valid, cc: "c@y.io" });
    await store.suppress({ address: "c@y.io", reason: "bounced" });
    await work();
    expect(provider.sent[0]?.cc).toEqual([]);
    const email = await store.emails.get(data?.id as string);
    expect(email?.status).toBe("sent");
    expect(email?.recipients.map((each) => [each.address, each.status, each.reason])).toEqual([
      ["b@y.io", "sent", undefined],
      ["c@y.io", "skipped", "suppressed"],
    ]);
  });

  test("someone who unsubscribed is left out even when the category was renamed since", async () => {
    const { store, mail, jobs, provider } = setup({ preferences });
    await mail.send({ ...valid, category: "news" });
    await mail.send({ ...valid, to: "c@y.io", category: "news" });
    await store.setPreference({ address: "b@y.io", category: "news", subscribed: false });
    const renamed = setup({
      store,
      preferences: { ...preferences, categories: [{ id: "letter", kind: "marketing" }] },
    });
    for (const { job } of jobs) await renamed.mail.processJob(job);
    expect(renamed.provider.sent.map((each) => each.to)).toEqual([["c@y.io"]]);
    expect(renamed.provider.sent[0]?.headers["List-Unsubscribe"]).toContain("https://app.test");
    expect(provider.sent).toHaveLength(0);
  });

  test("a marketing email keeps its one-click headers", async () => {
    const { provider, mail, work } = setup({ preferences });
    await mail.send({ ...valid, category: "news" });
    await work();
    expect(provider.sent[0]?.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  test("a webhook that arrives before the result is recorded keeps its effect", async () => {
    const { store, mail, work } = setup();
    const { data } = await mail.send(valid);
    const id = data?.id as string;
    await store.applyEvent({
      type: "delivered",
      provider: "test",
      recipient: "b@y.io",
      emailId: id,
      occurredAt: new Date(),
      dedupeKey: "k",
    });
    await work();
    const email = await store.emails.get(id);
    expect(email?.status).toBe("sent");
    expect(email?.recipients[0]?.status).toBe("delivered");
  });
});

describe("idempotency with a queue", () => {
  const keyed = { ...valid, idempotencyKey: "order-1" };

  test("two calls at the same moment queue one email", async () => {
    const { mail, jobs, store } = setup();
    const [first, second] = await Promise.all([mail.send(keyed), mail.send(keyed)]);
    expect(first.data?.status).toBe("queued");
    expect(second.data?.id).toBe(first.data?.id as string);
    expect(jobs).toHaveLength(1);
    expect(await store.emails.list()).toHaveLength(1);
  });

  /** A queue whose first `add()` fails, after `wait`. */
  function failsOnce(wait: Promise<unknown> = Promise.resolve()) {
    const { queue, jobs } = memoryQueue();
    let calls = 0;
    const add: Queue["add"] = async (job, options) => {
      if (calls++) return queue.add(job, options);
      await wait;
      throw new Error("ECONNRESET");
    };
    return { queue: { add }, jobs };
  }

  test("two calls at once, the queue refuses one job: the other call queues the email", async () => {
    const flaky = failsOnce();
    const { mail, provider, store } = setup({ queue: flaky.queue });
    const answers = await Promise.all([mail.send(keyed), mail.send(keyed)]);
    expect(answers.map((each) => each.error?.name ?? each.data?.status).sort()).toEqual([
      "queue_unavailable",
      "queued",
    ]);
    expect(flaky.jobs).toHaveLength(1);
    await mail.processJob(flaky.jobs[0]?.job as SendJob);
    expect(provider.sent).toHaveLength(1);
    expect((await store.emails.list()).map((each) => each.status)).toEqual(["sent"]);
  });

  test("a refusal that comes after the other call queued the email does not cancel it", async () => {
    let refuse = () => {};
    const flaky = failsOnce(new Promise<void>((resolve) => (refuse = resolve)));
    const { mail, provider } = setup({ queue: flaky.queue });
    const slow = mail.send(keyed);
    while (!(await mail.store?.emails.list())?.length) await Bun.sleep(1);
    expect((await mail.send(keyed)).data?.status).toBe("queued");
    refuse();
    expect((await slow).error?.name).toBe("queue_unavailable");
    await mail.processJob(flaky.jobs[0]?.job as SendJob);
    expect(provider.sent).toHaveLength(1);
  });

  test("called again after the queue refused, the email is queued under the same id", async () => {
    const flaky = failsOnce();
    const { mail, store } = setup({ queue: flaky.queue });
    expect((await mail.send(keyed)).error?.name).toBe("queue_unavailable");
    const [waiting] = await store.emails.list();
    expect(waiting?.error).toContain("queue");
    expect((await mail.send(keyed)).data).toMatchObject({ id: waiting?.id, status: "queued" });
    expect(await store.emails.list()).toHaveLength(1);
  });

  test("the same key in two tenants queues two emails", async () => {
    const { mail, jobs } = setup();
    await mail.send({ ...keyed, tenant: "t1" });
    await mail.send({ ...keyed, tenant: "t2" });
    expect(jobs).toHaveLength(2);
  });

  test("a retried call queues the email whose job was lost", async () => {
    const { mail, jobs } = setup();
    const first = await mail.send(keyed);
    jobs.length = 0; // the process stopped between the log and the queue
    const lost = memoryQueue();
    const { store } = mail;
    const again = createSendkora({
      mode: "production",
      providers: [testProvider()],
      routes: { transactional: { providers: ["test"] } },
      ...(store ? { store } : {}),
      queue: lost.queue,
    });
    expect((await again.send(keyed)).data).toMatchObject({
      id: first.data?.id as string,
      status: "queued",
    });
    expect(lost.jobs.map((each) => each.id)).toEqual([first.data?.id as string]);
  });

  test("a failed email is queued again under a new id", async () => {
    let bad = true;
    const { mail, work } = setup({}, testProvider({ fail: () => (bad ? refused() : undefined) }));
    const first = await mail.send(keyed);
    await work();
    bad = false;
    const second = await mail.send(keyed);
    expect(second.data?.status).toBe("queued");
    expect(second.data?.id).not.toBe(first.data?.id as string);
    await work();
    expect((await mail.send(keyed)).data).toMatchObject({ status: "sent", id: second.data?.id });
  });
});

describe("when the queue or the store is out of reach", () => {
  test("the queue refuses the job: the caller knows, the email is failed", async () => {
    const { mail, store } = setup({
      queue: {
        add: async () => {
          throw new Error("ECONNREFUSED");
        },
      },
    });
    const { data, error } = await mail.send(valid);
    expect(data).toBeNull();
    expect(error).toMatchObject({ name: "queue_unavailable", statusCode: 503 });
    expect((await store.failures())[0]?.recipients[0]?.status).toBe("failed");
  });

  test("the email was saved but the answer got lost: it is queued all the same", async () => {
    const { mail, store, jobs } = setup();
    const { saveEmail } = store;
    store.saveEmail = async (email) => {
      await saveEmail(email);
      throw new Error("connection lost");
    };
    expect((await mail.send(valid)).data?.status).toBe("queued");
    expect(jobs).toHaveLength(1);
  });

  test("the error of the queue never carries the body", async () => {
    let refuse = true;
    // What Drizzle throws: the query with its parameters, the driver's error as the cause.
    const leak = () =>
      Object.assign(new Error("Failed query: insert… params: Your code is 482913"), {
        cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
      });
    const { queue, jobs } = memoryQueue();
    const { mail, store, warnings } = setup(
      {
        queue: {
          add: async (job, options) => {
            if (refuse) throw leak();
            return queue.add(job, options);
          },
        },
      },
      testProvider({ fail: down }),
    );
    const text = "Your code is 482913";
    const { error } = await mail.send({ ...valid, text });
    expect(error?.message).toContain("ECONNREFUSED");
    refuse = false;
    await mail.send({ ...valid, text });
    refuse = true;
    const failed = await mail.processJob(jobs[0]?.job as SendJob).catch((each) => each);
    expect(failed).toBeInstanceOf(Error);
    const written = [error, await store.emails.list(), warnings, Bun.inspect(failed)];
    expect(JSON.stringify(written)).not.toContain("482913");
  });

  test("the store is back a moment after the email left: the result is recorded", async () => {
    const { mail, store, work, warnings } = setup();
    const { data } = await mail.send(valid);
    const { updateQueued } = store;
    store.updateQueued = async () => {
      store.updateQueued = updateQueued;
      throw new Error("connection lost");
    };
    await work();
    expect((await store.emails.get(data?.id as string))?.status).toBe("sent");
    expect(warnings.join()).not.toContain("could not record");
  });

  test("the store is down when the job starts: the queue must deliver it again", async () => {
    const { mail, store, jobs, provider } = setup();
    await mail.send(valid);
    store.emails.get = async () => {
      throw new Error("database down");
    };
    await expect(mail.processJob(jobs[0]?.job as SendJob)).rejects.toThrow("database down");
    expect(provider.sent).toHaveLength(0);
  });

  test("the store is down after the email left: no error, or it would be sent twice", async () => {
    const { mail, store, jobs, provider, warnings } = setup();
    await mail.send(valid);
    store.updateQueued = async () => {
      throw new Error("database down");
    };
    await mail.processJob(jobs[0]?.job as SendJob);
    expect(provider.sent).toHaveLength(1);
    expect(warnings.join()).toContain("database down");
  });
});

describe("scheduledAt", () => {
  test("waits until the date", async () => {
    const { mail, jobs } = setup();
    const at = new Date(Date.now() + 3_600_000);
    await mail.send({ ...valid, scheduledAt: at });
    await mail.send({ ...valid, scheduledAt: at.toISOString() });
    for (const { delaySeconds } of jobs) {
      expect(delaySeconds).toBeGreaterThan(3595);
      expect(delaySeconds).toBeLessThanOrEqual(3600);
    }
  });

  test("a past date goes out now", async () => {
    const { mail, jobs } = setup();
    await mail.send({ ...valid, scheduledAt: new Date(0) });
    expect(jobs[0]?.delaySeconds).toBe(0);
  });

  test("refuses a date it cannot be sure of", async () => {
    const { mail, jobs } = setup();
    // The last one has no time zone: it would depend on the server's.
    for (const scheduledAt of ["in 1 min", "1", new Date(Number.NaN), "2027-01-01T10:00:00"])
      expect((await mail.send({ ...valid, scheduledAt })).error?.name).toBe("validation_error");
    expect(jobs).toHaveLength(0);
  });

  test("needs a queue", async () => {
    const mail = createSendkora({ mode: "test", providers: [], store: memoryStore() });
    const { error } = await mail.send({ ...valid, scheduledAt: new Date() });
    expect(error?.message).toContain("`queue`");
  });

  test("an email still waiting is not purged", async () => {
    const { mail, store, work } = setup();
    const { data } = await mail.send({ ...valid, scheduledAt: new Date(Date.now() + 9e9) });
    expect(await store.purge(new Date(Date.now() + 1000))).toBe(0);
    await work();
    expect(await store.purge(new Date(Date.now() + 1000))).toBe(1);
    expect(await store.emails.get(data?.id as string)).toBeNull();
  });
});

describe("modes and configuration", () => {
  test("test mode keeps emails in the outbox at once, with their date", async () => {
    const { mail, jobs } = setup({ mode: "test" });
    const at = new Date("2030-01-01T10:00:00Z");
    const { data } = await mail.send({ ...valid, scheduledAt: at });
    expect(data?.status).toBe("sent");
    expect(jobs).toHaveLength(0);
    expect(mail.outbox[0]?.scheduledAt).toEqual(at);
  });

  test("development mode goes through the queue to Mailpit, never to a provider", async () => {
    const { mail, provider, store, work, jobs } = setup({
      mode: "development",
      mailpit: {
        fetch: (async () => {
          throw new Error("refused");
        }) as unknown as typeof fetch,
      },
    });
    const { data } = await mail.send(valid);
    expect(data?.status).toBe("queued");
    await work();
    expect(provider.sent).toHaveLength(0);
    expect(jobs).toHaveLength(0);
    expect((await store.emails.get(data?.id as string))?.status).toBe("failed");
  });

  test("a queue needs a store", () => {
    expect(() => createSendkora({ mode: "test", queue: memoryQueue().queue })).toThrow("`store`");
  });

  test("processJob without a queue says what is missing", async () => {
    const { mail, jobs } = setup();
    await mail.send(valid);
    const worker = createSendkora({ mode: "test", store: memoryStore() });
    await expect(worker.processJob(jobs[0]?.job as SendJob)).rejects.toThrow("`queue`");
  });
});
