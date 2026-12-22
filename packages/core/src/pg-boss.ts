/*
 * The queue on pg-boss 12: the jobs live in the app's PostgreSQL, so there is no other service to
 * run. The app creates, starts and stops its own PgBoss.
 */
import type { Queue, SendJob } from "./queue.ts";

// Structural type: pg-boss stays the app's dependency.
type Boss = {
  createQueue(name: string, options?: object): Promise<void>;
  send(name: string, data: object, options?: object): Promise<string | null>;
  work(
    name: string,
    options: { localConcurrency: number; burstWhenBatchFull: boolean },
    handler: (jobs: { data: SendJob }[]) => Promise<void>,
  ): Promise<string>;
};

/*
 * The retries here only cover a worker that could not work (stopped, database out of reach): the
 * tries at the providers are planned by Sendkora. A job holds the body of an email, so it is
 * deleted one hour after it ends.
 */
const QUEUE_OPTIONS = {
  retryLimit: 10,
  retryDelay: 30,
  retryBackoff: true,
  retryDelayMax: 3600,
  // The job of a killed worker is taken back after about 2 minutes, not when it expires.
  heartbeatSeconds: 60,
  deleteAfterSeconds: 3600,
};

export type PgBossQueue = Queue & {
  /** Starts sending: `await queue.work(mail.processJob)`, once, in the worker process. */
  work(processJob: (job: SendJob) => Promise<void>): Promise<void>;
};

export function pgBossQueue(
  boss: Boss,
  options: {
    /** The queue's name in pg-boss; "sendkora-send" by default. */
    name?: string;
    /** Emails sent at the same time by one worker process; 5 by default. */
    concurrency?: number;
  } = {},
): PgBossQueue {
  const name = options.name ?? "sendkora-send";
  let created: Promise<void> | undefined;
  // Creating a queue that exists changes nothing; after a failure, the next call tries again.
  const ready = () => {
    created ??= boss.createQueue(name, QUEUE_OPTIONS).catch((error) => {
      created = undefined;
      throw error;
    });
    return created;
  };
  return {
    async add(job, { id, delaySeconds }) {
      await ready();
      // Answers null for an id it already has: the email is queued, which is what was asked.
      await boss.send(name, job, { id, startAfter: delaySeconds });
    },
    async work(processJob) {
      await ready();
      // After each email the next one is taken at once: pg-boss waits only when the queue is empty.
      const work = { localConcurrency: options.concurrency ?? 5, burstWhenBatchFull: true };
      await boss.work(name, work, async (jobs) => {
        for (const job of jobs) await processJob(job.data);
      });
    },
  };
}
