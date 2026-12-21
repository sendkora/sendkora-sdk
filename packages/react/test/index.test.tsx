import { describe, expect, test } from "bun:test";
import { createSendkora, memoryStore, type PreferenceState } from "@sendkora/core";
import { renderToStaticMarkup } from "react-dom/server";
import { PreferenceCenter, Unsubscribe } from "../src/index.tsx";

const state = (overrides: Partial<PreferenceState> = {}): PreferenceState => ({
  address: "ada@example.com",
  categories: [
    { id: "security", kind: "transactional", required: true, subscribed: true },
    { id: "news", kind: "marketing", required: false, subscribed: true },
    { id: "digest", kind: "marketing", required: false, subscribed: false },
  ],
  ...overrides,
});
const labels = {
  security: { label: "Sécurité", description: "Connexions et codes" },
  news: { label: "Nouveautés" },
};
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const inputs = (markup: string) =>
  [...markup.matchAll(/<input([^>]*)\/?>/g)].map(([, attributes]) => ({
    type: /type="([^"]*)"/.exec(attributes as string)?.[1],
    name: /name="([^"]*)"/.exec(attributes as string)?.[1] as string,
    value: /value="([^"]*)"/.exec(attributes as string)?.[1] as string,
    checked: /checked=""/.test(attributes as string),
    disabled: /disabled=""/.test(attributes as string),
  }));
/** What a browser would post: hidden fields and the boxes that are checked and enabled. */
const form = (markup: string) => {
  const data = new FormData();
  for (const input of inputs(markup))
    if (input.type === "hidden" || (input.checked && !input.disabled))
      data.append(input.name, input.value);
  return data;
};

describe("PreferenceCenter", () => {
  test("lists every category with its label, the required one locked", () => {
    const markup = html(<PreferenceCenter state={state()} labels={labels} locale="fr" />);
    expect(markup).toContain("Vos préférences d’e-mail");
    expect(markup).toContain("ada@example.com");
    expect(markup).toContain("Sécurité");
    expect(markup).toContain("Connexions et codes");
    expect(markup).toContain("Toujours envoyé");
    expect(markup).toContain(">digest<");
    expect(inputs(markup).find((each) => each.value === "security")?.disabled).toBe(true);
    expect(markup).toContain('method="post"');
    expect(markup).not.toContain("enregistrées");
  });

  test("posts exactly what mail.preferences.update reads", async () => {
    const store = memoryStore();
    const mail = createSendkora({
      mode: "test",
      store,
      preferences: {
        categories: [
          { id: "security", kind: "transactional", required: true },
          { id: "news", kind: "marketing" },
          { id: "digest", kind: "marketing", default: false },
        ],
        unsubscribeUrl: "https://app.test/unsubscribe",
        secret: "s".repeat(32),
      },
    });
    const url = await mail.preferences?.url({ address: "ada@example.com" });
    const token = new URL(url as string).searchParams.get("token") as string;
    const before = (await mail.preferences?.get(token)) as PreferenceState;
    const posted = form(html(<PreferenceCenter state={before} />));
    expect(posted.getAll("category")).toEqual(["news", "digest"]);
    const after = await mail.preferences?.update(token, posted);
    expect(after?.categories.map((each) => each.subscribed)).toEqual([true, true, false]);
  });

  test("says when the choices were saved, in English by default", () => {
    const markup = html(<PreferenceCenter state={state()} saved />);
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Your preferences are saved.");
  });

  test("leaves out its stylesheet when asked", () => {
    expect(html(<PreferenceCenter state={state()} />)).toContain("<style>");
    expect(html(<PreferenceCenter state={state()} unstyled />)).not.toContain("<style>");
  });
});

describe("Unsubscribe", () => {
  test("asks before turning a category off, then offers to come back", () => {
    const ask = html(
      <Unsubscribe state={state({ category: "news" })} labels={labels} locale="fr" />,
    );
    expect(ask).toContain("Se désinscrire de « Nouveautés » ?");
    expect(form(ask).getAll("category")).toEqual(["news"]);
    expect(form(ask).getAll("subscribed")).toEqual([]);

    const off = state({ category: "news" });
    (off.categories[1] as { subscribed: boolean }).subscribed = false;
    const done = html(<Unsubscribe state={off} labels={labels} locale="fr" manageUrl="/prefs" />);
    expect(done).toContain("Désinscription confirmée");
    expect(form(done).getAll("subscribed")).toEqual(["news"]);
    expect(done).toContain('href="/prefs"');
  });

  test("explains that a required category cannot be turned off", () => {
    const markup = html(<Unsubscribe state={state({ category: "security" })} locale="fr" />);
    expect(markup).toContain("ne peuvent pas être désactivés");
    expect(markup).not.toContain("<form");
  });

  test("shows the preference center for a link without a category", () => {
    expect(html(<Unsubscribe state={state()} locale="fr" />)).toContain("Vos préférences d’e-mail");
  });
});
