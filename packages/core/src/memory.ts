/*
 * A Store in memory: for tests and for trying Sendkora out. Everything is lost on restart, so
 * a production app uses @sendkora/prisma (or its own Store) instead.
 */
import {
  aggregateStats,
  applyEventToRecipient,
  type EmailFilter,
  limitOf,
  type Preference,
  type Store,
  type StoredEmail,
  type Suppression,
  suppressionApplies,
} from "./store.ts";
import type { NormalizedEvent } from "./types.ts";

// Copies in and out, like a database: a caller never mutates what is stored.
const copy = <T>(value: T): T => structuredClone(value);

export function memoryStore(): Store {
  const emails = new Map<string, StoredEmail>();
  const events: NormalizedEvent[] = [];
  const dedupe = new Set<string>();
  let suppressions: Suppression[] = [];
  const choices: Preference[] = [];

  // Reversed first: in the same millisecond, the last saved is the newest.
  const newestFirst = (list: StoredEmail[]) =>
    list.reverse().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  function matches(email: StoredEmail, filter: EmailFilter): boolean {
    const address = filter.address?.toLowerCase();
    return (
      (filter.tenant === undefined || email.tenant === filter.tenant) &&
      (filter.status === undefined || email.status === filter.status) &&
      (filter.kind === undefined || email.kind === filter.kind) &&
      (filter.category === undefined || email.category === filter.category) &&
      (filter.provider === undefined || email.provider === filter.provider) &&
      (filter.from === undefined || email.createdAt >= filter.from) &&
      (filter.to === undefined || email.createdAt < filter.to) &&
      (address === undefined || email.recipients.some((each) => each.address === address))
    );
  }

  return {
    async saveEmail(email) {
      if (emails.has(email.id)) throw new Error(`Email ${email.id} is already saved.`);
      emails.set(email.id, copy(email));
    },

    async updateQueued(id, { skipped = [], error, ...changes }) {
      const email = emails.get(id);
      if (email?.status !== "queued") return;
      const reasons = new Map(skipped.map((each) => [each.address, each.reason]));
      const { error: _last, ...rest } = email;
      emails.set(id, {
        ...rest,
        ...changes,
        ...(error ? { error } : {}),
        recipients: email.recipients.map((each) => {
          if (each.status !== "queued") return each;
          const reason = reasons.get(each.address);
          return reason
            ? { ...each, status: "skipped", reason }
            : { ...each, status: changes.status };
        }),
      });
    },

    async findIdempotent(key, tenant) {
      const [found] = newestFirst(
        [...emails.values()].filter(
          (email) => email.idempotencyKey === key && email.tenant === tenant,
        ),
      );
      return found ? copy(found) : null;
    },

    async applyEvent(event) {
      const email =
        (event.emailId ? emails.get(event.emailId) : undefined) ??
        (event.providerMessageId
          ? [...emails.values()].find((each) => each.providerMessageId === event.providerMessageId)
          : undefined);
      if (dedupe.has(event.dedupeKey))
        return { duplicate: true, email: email ? copy(email) : null };
      dedupe.add(event.dedupeKey);
      events.push(copy({ ...event, ...(email ? { emailId: email.id } : {}) }));
      if (!email) return { duplicate: false, email: null };
      email.recipients = email.recipients.map((recipient) =>
        recipient.address === event.recipient ? applyEventToRecipient(recipient, event) : recipient,
      );
      return { duplicate: false, email: copy(email) };
    },

    async suppressed(addresses, tenant) {
      const wanted = new Set(addresses.map((address) => address.toLowerCase()));
      return [
        ...new Set(
          suppressions
            .filter((entry) => wanted.has(entry.address) && suppressionApplies(entry, tenant))
            .map((entry) => entry.address),
        ),
      ];
    },

    async suppress({ address, tenant, reason }) {
      const lower = address.toLowerCase();
      if (suppressions.some((entry) => entry.address === lower && entry.tenant === tenant)) return;
      suppressions.push({
        address: lower,
        ...(tenant ? { tenant } : {}),
        reason,
        createdAt: new Date(),
      });
    },

    async unsuppress(address, tenant) {
      const lower = address.toLowerCase();
      suppressions = suppressions.filter(
        (entry) => !(entry.address === lower && entry.tenant === tenant),
      );
    },

    async preferences({ addresses, category, tenant }) {
      const wanted = new Set(addresses.map((address) => address.toLowerCase()));
      return choices
        .filter(
          (row) =>
            wanted.has(row.address) &&
            (category === undefined || row.category === category) &&
            suppressionApplies(row, tenant),
        )
        .map(copy);
    },

    async setPreference({ address, tenant: given, category, subscribed }) {
      const lower = address.toLowerCase();
      const tenant = given || undefined;
      const row = {
        address: lower,
        ...(tenant ? { tenant } : {}),
        category,
        subscribed,
        updatedAt: new Date(),
      };
      const index = choices.findIndex(
        (each) => each.address === lower && each.tenant === tenant && each.category === category,
      );
      if (index === -1) choices.push(row);
      else choices[index] = row;
    },

    async stats(query) {
      return aggregateStats([...emails.values()], query);
    },

    emails: {
      async list(filter = {}) {
        return newestFirst([...emails.values()].filter((email) => matches(email, filter)))
          .slice(0, limitOf(filter.limit))
          .map(copy);
      },
      async get(id) {
        const email = emails.get(id);
        if (!email) return null;
        const timeline = events
          .filter((event) => event.emailId === id)
          .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
        return copy({ ...email, events: timeline });
      },
    },

    async failures(query = {}) {
      const failed = (email: StoredEmail) =>
        email.status === "failed" ||
        email.recipients.some((each) => each.status === "failed" || each.status === "bounced");
      return newestFirst(
        [...emails.values()].filter(
          (email) => failed(email) && (query.tenant === undefined || email.tenant === query.tenant),
        ),
      )
        .slice(0, limitOf(query.limit))
        .map(copy);
    },

    async recipient(address, tenant) {
      const lower = address.toLowerCase();
      return {
        emails: newestFirst(
          [...emails.values()].filter((email) =>
            matches(email, { address: lower, ...(tenant ? { tenant } : {}) }),
          ),
        ).map(copy),
        suppressions: suppressions
          .filter(
            (entry) =>
              entry.address === lower &&
              (tenant === undefined || suppressionApplies(entry, tenant)),
          )
          .map(copy),
        preferences: choices
          .filter(
            (row) =>
              row.address === lower && (tenant === undefined || suppressionApplies(row, tenant)),
          )
          .map(copy),
      };
    },

    async purge(before) {
      let removed = 0;
      for (const [id, email] of emails)
        if (email.createdAt < before && email.status !== "queued") {
          emails.delete(id);
          removed++;
        }
      for (let index = events.length - 1; index >= 0; index--)
        if ((events[index] as NormalizedEvent).occurredAt < before) events.splice(index, 1);
      return removed;
    },
  };
}
