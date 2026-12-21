/*
 * Sendkora's tables and store for MySQL and MariaDB. Export the tables from your Drizzle schema so
 * drizzle-kit creates them, then pass your db to drizzleStore().
 */
import type { Store, Tag } from "@sendkora/core";
import {
  boolean,
  datetime,
  index,
  int,
  json,
  type MySqlDatabase,
  type MySqlQueryResultHKT,
  mysqlTable,
  type PreparedQueryHKTBase,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { createStore } from "./store.ts";

// Indexed columns are VARCHAR (an index on TEXT needs a prefix); lengths keep each key under
// MySQL's 3,072-byte limit in utf8mb4.
const at = (name: string) => datetime(name, { fsp: 3, mode: "date" });
const id = (name: string) => varchar(name, { length: 64 });
const word = (name: string) => varchar(name, { length: 32 });
const key = (name: string) => varchar(name, { length: 255 });
const tenant = (name: string) => varchar(name, { length: 191 });
const address = (name: string) => varchar(name, { length: 320 });

export const sendkoraEmails = mysqlTable(
  "sendkora_emails",
  {
    id: id("id").primaryKey(),
    tenant: tenant("tenant"),
    from: text("from").notNull(),
    subject: text("subject").notNull(),
    kind: word("kind").notNull(),
    category: tenant("category"),
    tags: json("tags").$type<Tag[]>().notNull(),
    status: word("status").notNull(),
    provider: id("provider"),
    providerMessageId: key("provider_message_id"),
    attempts: int("attempts").notNull(),
    error: text("error"),
    idempotencyKey: key("idempotency_key"),
    createdAt: at("created_at").notNull(),
  },
  (t) => [
    index("sendkora_emails_created_at_idx").on(t.createdAt),
    index("sendkora_emails_tenant_created_at_idx").on(t.tenant, t.createdAt),
    index("sendkora_emails_provider_message_id_idx").on(t.providerMessageId),
    index("sendkora_emails_idempotency_key_idx").on(t.idempotencyKey),
  ],
);

export const sendkoraRecipients = mysqlTable(
  "sendkora_recipients",
  {
    emailId: id("email_id")
      .notNull()
      .references(() => sendkoraEmails.id, { onDelete: "cascade" }),
    address: address("address").notNull(),
    type: word("type").notNull(),
    status: word("status").notNull(),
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

export const sendkoraEvents = mysqlTable(
  "sendkora_events",
  {
    dedupeKey: varchar("dedupe_key", { length: 512 }).primaryKey(),
    emailId: id("email_id").references(() => sendkoraEmails.id, { onDelete: "cascade" }),
    type: word("type").notNull(),
    provider: id("provider").notNull(),
    recipient: address("recipient").notNull(),
    providerMessageId: key("provider_message_id"),
    tenant: tenant("tenant"),
    occurredAt: at("occurred_at").notNull(),
    reason: text("reason"),
  },
  (t) => [
    index("sendkora_events_email_id_idx").on(t.emailId),
    index("sendkora_events_occurred_at_idx").on(t.occurredAt),
  ],
);

export const sendkoraSuppressions = mysqlTable(
  "sendkora_suppressions",
  {
    id: id("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    address: address("address").notNull(),
    tenant: tenant("tenant"),
    reason: text("reason").notNull(),
    createdAt: at("created_at")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("sendkora_suppressions_address_tenant_key").on(t.address, t.tenant)],
);

/** One person's choice for one category; without a tenant it holds for the whole app. */
export const sendkoraPreferences = mysqlTable(
  "sendkora_preferences",
  {
    id: id("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    address: address("address").notNull(),
    tenant: tenant("tenant"),
    category: tenant("category").notNull(),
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

/** Sendkora's store on MySQL or MariaDB (mysql2, PlanetScale…). */
export function drizzleStore(
  db: MySqlDatabase<MySqlQueryResultHKT, PreparedQueryHKTBase, Record<string, unknown>>,
): Store {
  return createStore(db, {
    emails: sendkoraEmails,
    recipients: sendkoraRecipients,
    events: sendkoraEvents,
    suppressions: sendkoraSuppressions,
    preferences: sendkoraPreferences,
  });
}
