import type { DnsRecord, Provider } from "./types.ts";

export type DomainSetup = {
  domain: string;
  /** One entry per provider of the routes that declares domains by its API. */
  providers: { provider: string; providerDomainId: string; records: DnsRecord[] }[];
  /** Sendkora's DMARC advice: publish it unless the domain has its own policy. */
  dmarc: DnsRecord;
};

export const normalizeDomain = (domain: string) => domain.trim().toLowerCase().replace(/\.+$/, "");

/** A starting DMARC policy that only reports: tighten it once the domain sends cleanly. */
export const dmarcRecord = (domain: string): DnsRecord => ({
  purpose: "dmarc",
  type: "TXT",
  name: `_dmarc.${domain}`,
  value: "v=DMARC1; p=none;",
});

/** Declares the domain at each provider that can, and gathers the records to publish. */
export async function addDomain(providers: Provider[], domain: string): Promise<DomainSetup> {
  const name = normalizeDomain(domain);
  const added: DomainSetup["providers"] = [];
  for (const provider of providers) {
    if (!provider.domains) continue;
    const { providerDomainId, records } = await provider.domains.add(name);
    added.push({ provider: provider.name, providerDomainId, records });
  }
  return { domain: name, providers: added, dmarc: dmarcRecord(name) };
}

/** Asks each provider whether it can send from the domain yet. */
export async function verifyDomain(
  providers: Provider[],
  setup: DomainSetup,
): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const entry of setup.providers) {
    const provider = providers.find((each) => each.name === entry.provider);
    result[entry.provider] = provider?.domains
      ? await provider.domains.verify(setup.domain, entry.providerDomainId)
      : false;
  }
  return result;
}
