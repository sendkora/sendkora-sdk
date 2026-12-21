/*
 * Sendkora's tables and store for PostgreSQL. Export the tables from your Drizzle schema so
 * drizzle-kit creates them, then pass your db to drizzleStore().
 */
import type { Store, Tag } from "@sendkora/core";
import {
  boolean,
  index,
  integer,
  jsonb,
  type PgDatabase,
  type PgQueryResultHKT,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createStore } from "./store.ts";

const at = (name: string) => timestamp(name, { withTimezone: true, precision: 3, mode: "date" });

export const sendkoraEmails = pgTable(
  "sendkora_emails",
  {
    id: text("id").primaryKey(),
    tenant: text("tenant"),
    from: text("from").notNull(),
    subject: text("subject").notNull(),
    kind: text("kind").notNull(),
    category: text("category"),
    tags: jsonb("tags").$type<Tag[]>().notNull(),
    status: text("status").notNull(),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    attempts: integer("attempts").notNull(),
    error: text("error"),
    idempotencyKey: text("idempotency_key"),
    createdAt: at("created_at").notNull(),
  },
  (t) => [
    index("sendkora_emails_created_at_idx").on(t.createdAt),
    index("sendkora_emails_tenant_created_at_idx").on(t.tenant, t.createdAt),
    index("sendkora_emails_provider_message_id_idx").on(t.providerMessageId),
    index("sendkora_emails_idempotency_key_idx").on(t.idempotencyKey),
  ],
);

export const sendkoraRecipients = pgTable(
  "sendkora_recipients",
  {
    emailId: text("email_id")
      .notNull()
      .references(() => sendkoraEmails.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    type: text("type").notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    deliveredAt: at("delivered_at"),
    openedAt: at("opened_at"),
    clickedAt: at("clicked_at"),
    bouncedAt: at("bounced_at"),
    complainedAt: at("complained_at"),
    failedAt: at("failed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.emailId, t.address] }),
    index("sendkora_recipients_address_idx").on(t.address),
  ],
);

export const sendkoraEvents = pgTable(
  "sendkora_events",
  {
    dedupeKey: text("dedupe_key").primaryKey(),
    emailId: text("email_id").references(() => sendkoraEmails.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    recipient: text("recipient").notNull(),
    providerMessageId: text("provider_message_id"),
    tenant: text("tenant"),
    occurredAt: at("occurred_at").notNull(),
    reason: text("reason"),
  },
  (t) => [
    index("sendkora_events_email_id_idx").on(t.emailId),
    index("sendkora_events_occurred_at_idx").on(t.occurredAt),
  ],
);

export const sendkoraSuppressions = pgTable(
  "sendkora_suppressions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    address: text("address").notNull(),
    tenant: text("tenant"),
    reason: text("reason").notNull(),
    createdAt: at("created_at")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("sendkora_suppressions_address_tenant_key").on(t.address, t.tenant)],
);

/** One person's choice for one category; without a tenant it holds for the whole app. */
export const sendkoraPreferences = pgTable(
  "sendkora_preferences",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    address: text("address").notNull(),
    tenant: text("tenant"),
    category: text("category").notNull(),
    subscribed: boolean("subscribed").notNull(),
    updatedAt: at("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("sendkora_preferences_address_tenant_category_key").on(
      t.address,
      t.tenant,
      t.category,
    ),
    index("sendkora_preferences_address_idx").on(t.address),
  ],
);

/** Sendkora's store on PostgreSQL (node-postgres, postgres.js, Neon, PGlite…). */
export function drizzleStore(db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>): Store {
  return createStore(db, {
    emails: sendkoraEmails,
    recipients: sendkoraRecipients,
    events: sendkoraEvents,
    suppressions: sendkoraSuppressions,
    preferences: sendkoraPreferences,
  });
}
