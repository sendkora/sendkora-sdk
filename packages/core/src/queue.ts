/*
 * The queue between `send()` and the worker that sends. The whole email travels in the job, so
 * the store never holds a body and any queue that takes JSON works.
 */
import type { OutboundAttachment, OutboundMessage } from "./types.ts";
import { fromBase64, sha256Hex, toBase64 } from "./util.ts";

/** One pass of an email through its route. Plain JSON: attachments are in base64. */
export type SendJob = {
  message: Omit<OutboundMessage, "attachments"> & {
    attachments: (Omit<OutboundAttachment, "content"> & { content: string })[];
  };
  category?: string;
  /** Passes through the route made before this one. */
  pass: number;
  /** Tries at a provider made by those passes. */
  attempts: number;
};

/**
 * Where `send()` puts its jobs. A queue must keep a job once `add()` resolved, ignore a job
 * whose `id` it already has, and hand a job to one worker at a time.
 */
export type Queue = {
  /** `id` is a UUID; the job must not start before `delaySeconds`. */
  add(job: SendJob, options: { id: string; delaySeconds: number }): Promise<void>;
};

/** Seconds before each new pass, when every provider of the route was down. */
export const PASS_DELAYS = [60, 300, 1800, 7200];

export const toJobMessage = (message: OutboundMessage): SendJob["message"] => ({
  ...message,
  attachments: message.attachments.map((file) => ({ ...file, content: toBase64(file.content) })),
});

export const fromJobMessage = (message: SendJob["message"]): OutboundMessage => ({
  ...message,
  attachments: message.attachments.map((file) => ({ ...file, content: fromBase64(file.content) })),
});

/** The same parts give the same UUID: two calls doing the same thing meet on one id. */
export async function stableId(...parts: (string | number | null)[]): Promise<string> {
  const hash = await sha256Hex(JSON.stringify(parts));
  // Version 8 (free form) and its variant bits, so strict UUID parsers accept it.
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
