import { expect, test } from "bun:test";
import { createSendkora } from "../src/client.ts";
import { testProvider } from "../src/providers/test.ts";

test("declares a domain at each provider of the routes once, with DMARC advice", async () => {
  const added: string[] = [];
  const domains = (prefix: string) => ({
    async add(domain: string) {
      added.push(`${prefix}:${domain}`);
      return {
        providerDomainId: `${prefix}-1`,
        records: [
          {
            purpose: "dkim" as const,
            type: "TXT" as const,
            name: `${prefix}._domainkey.${domain}`,
            value: "v=DKIM1",
          },
        ],
      };
    },
    async verify(_domain: string, id: string) {
      return id === "a-1";
    },
  });
  const mail = createSendkora({
    mode: "production",
    providers: [
      testProvider({ name: "a", domains: domains("a") }),
      testProvider({ name: "b", domains: domains("b") }),
      testProvider({ name: "c" }),
    ],
    routes: { transactional: { providers: ["a", "c"] }, marketing: { providers: ["a", "b"] } },
    logger: { warn() {} },
  });
  const setup = await mail.domains.add(" Acme.COM. ");
  expect(added).toEqual(["a:acme.com", "b:acme.com"]);
  expect(setup.domain).toBe("acme.com");
  expect(setup.providers.map((each) => each.provider)).toEqual(["a", "b"]);
  expect(setup.dmarc).toEqual({
    purpose: "dmarc",
    type: "TXT",
    name: "_dmarc.acme.com",
    value: "v=DMARC1; p=none;",
  });
  expect(await mail.domains.verify(setup)).toEqual({ a: true, b: false });
});
