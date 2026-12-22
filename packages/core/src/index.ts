export {
  createSendkora,
  type Mode,
  type OutboxEntry,
  type RouteConfig,
  type SendData,
  type Sendkora,
  SendkoraConfigError,
  type SendkoraOptions,
  type SendResponse,
  type SkippedRecipient,
} from "./client.ts";
export { type DomainSetup, dmarcRecord, normalizeDomain } from "./domains.ts";
export { memoryStore } from "./memory.ts";
export type { SendAttachment, SendError, SendErrorName, SendInput } from "./message.ts";
export type {
  CategoryState,
  LinkSubject,
  PreferenceCategory,
  PreferenceState,
  Preferences,
  PreferencesOptions,
} from "./preferences.ts";
export type { Queue, SendJob } from "./queue.ts";
export * from "./store.ts";
export * from "./types.ts";

export const VERSION = "0.4.1";
