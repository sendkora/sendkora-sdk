// bun run gallery: renders every model × content × brand × scheme into gallery/e/, measures
// them with Playwright (under Node) and writes gallery/index.html and the README images.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ContentId,
  catalog,
  contents,
  createEmails,
  defineTheme,
  examples,
  type ModelId,
  palette,
  sendkoraTheme,
  type Theme,
} from "../packages/templates/src/index.ts";

const root = join(import.meta.dir, "..");
const out = join(root, "gallery");
const templates = join(root, "packages", "templates");
// react-email belongs to the templates package; the repository root does not install it.
const { render } = (await import(Bun.resolveSync("react-email", templates))) as {
  render: (node: unknown) => Promise<string>;
};

const SYS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const BRANDS: Record<string, Theme> = {
  sendkora: sendkoraTheme,
  nuvia: defineTheme({
    name: "Nuvia",
    brand: "#1D4ED8",
    brandOnDark: "#8EB0FA",
    tint: "#EEF3FD",
    radius: 8,
    address: "12 rue des Cocotiers, Cotonou",
    domain: "nuvia.example",
  }),
  baobab: defineTheme({
    name: "Baobab",
    brand: "#166534",
    brandOnDark: "#7DD69B",
    tint: "#EEF5F0",
    radius: 2,
    fontHeading: `Georgia, 'Times New Roman', serif`,
    address: "Lot 24, quartier Ganhi, Cotonou",
    domain: "baobab.example",
  }),
  lagune: defineTheme({
    name: "Lagune",
    brand: "#0E7490",
    brandOnDark: "#7DD3E5",
    tint: "#EBF5F8",
    radius: 16,
    fontHeading: `'Trebuchet MS', 'Segoe UI', sans-serif`,
    fontBody: SYS,
    address: "Boulevard du Mono, Lomé",
    domain: "lagune.example",
  }),
};
const BRAND_NAMES = { sendkora: "Sendkora", nuvia: "Nuvia", baobab: "Baobab", lagune: "Lagune" };
const CONTENT_NAMES: Record<ContentId, string> = {
  "verification-code": "Code",
  "magic-link": "Lien de connexion",
  "reset-password": "Mot de passe",
  invitation: "Invitation",
  welcome: "Bienvenue",
  custom: "Libre",
};
const FUNCTIONS = {
  "verification-code": "verificationCode",
  "magic-link": "magicLink",
  "reset-password": "resetPassword",
  invitation: "invitation",
  welcome: "welcome",
  custom: "custom",
} as const;
const SCHEMES = ["light", "dark"] as const;
const IDS = catalog.models.map((m) => m.id);
const CONTENTS = Object.keys(contents) as ContentId[];
const LOGOS =
  "https://raw.githubusercontent.com/sendkora/sendkora-sdk/main/packages/templates/assets/";
const DARK = "@media (prefers-color-scheme: dark){";

/** The colour behind each model, so a preview shorter than its card does not show a gap. */
function backdrop(id: ModelId, theme: Theme, scheme: "light" | "dark"): string {
  const p = palette(theme, scheme);
  const d = palette(theme, "dark");
  if (id === "console") return d.canvas;
  if (id === "letter" || id === "editorial") return p.paper;
  if (id === "ticket" && scheme === "light") return p.surface;
  return p.canvas;
}

rmSync(join(out, "e"), { recursive: true, force: true });
mkdirSync(join(out, "images"), { recursive: true });
mkdirSync(join(out, "assets"), { recursive: true });
for (const file of ["sendkora-logo-color.png", "sendkora-logo-ondark.png"])
  copyFileSync(join(templates, "assets", file), join(out, "assets", file));

const backgrounds: Record<string, string> = {};
for (const id of IDS) {
  mkdirSync(join(out, "e", id), { recursive: true });
  for (const [brand, theme] of Object.entries(BRANDS)) {
    const emails = createEmails({
      template: id,
      theme,
      locale: "fr",
      timeZone: "Africa/Porto-Novo",
    });
    for (const scheme of SCHEMES) {
      backgrounds[`${id}-${brand}-${scheme}`] = backdrop(id, theme, scheme);
      for (const content of CONTENTS) {
        const element = emails[FUNCTIONS[content]](examples.fr[content] as never);
        // The gallery forces each scheme: an iframe would otherwise follow the visitor's system.
        const html = (await render(element))
          .replaceAll(DARK, scheme === "dark" ? "@media all{" : "@media not all{")
          .replaceAll(LOGOS, "../../assets/");
        writeFileSync(join(out, "e", id, `${content}-${brand}-${scheme}.html`), html);
      }
    }
  }
}

const measured = spawnSync(
  "node",
  [
    join(import.meta.dir, "measure-gallery.mjs"),
    out,
    IDS.map((id) => `${id}/magic-link-sendkora-light`).join(","),
  ],
  { encoding: "utf8", maxBuffer: 1 << 24 },
);
if (measured.status !== 0) {
  console.error(measured.stderr);
  process.exit(1);
}
const heights = JSON.parse(measured.stdout) as Record<string, number>;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const radios = (name: string, items: [string, string][], checked: string) =>
  items
    .map(
      ([value, label]) =>
        `<label><input type="radio" name="${name}" value="${value}"${value === checked ? " checked" : ""}><span>${esc(label)}</span></label>`,
    )
    .join("");

const first = (id: string) => `${id}/verification-code-sendkora-light`;
const cards = catalog.models
  .map(
    (m) => `<article class="model">
  <div class="frame" style="background:${backgrounds[`${m.id}-sendkora-light`]}">
    <iframe data-model="${m.id}" src="e/${first(m.id)}.html" data-h="${heights[first(m.id)]}" height="${heights[first(m.id)]}" title="Aperçu du modèle ${esc(m.name.fr)}" scrolling="no" loading="lazy"></iframe>
  </div>
  <div class="meta">
    <div class="name"><h2>${esc(m.name.fr)}</h2><code class="id">${m.id}</code></div>
    <p>${esc(m.description.fr)}</p>
    <div class="cmdrow">
      <code class="cmd"><span class="prompt" aria-hidden="true">$</span><span id="cmd-${m.id}">bunx @sendkora/cli use ${m.id}</span></code>
      <button type="button" data-copy="cmd-${m.id}" aria-label="Copier la commande du modèle ${esc(m.name.fr)}">Copier</button>
    </div>
  </div>
</article>`,
  )
  .join("\n");

const page = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Modèles d'e-mail Sendkora</title>
<meta name="description" content="Cinq modèles d'e-mail pour React Email, aux couleurs de votre app : lettre, carte, ticket, console, éditorial.">
<link rel="icon" href="assets/sendkora-logo-color.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Instrument+Sans:wght@500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:#0A0A0A;--muted:#52525B;--line:#E4E4E7;--soft:#F4F4F5;--edge:#71717A;--sans:Inter,${SYS};--head:'Instrument Sans',Inter,${SYS};--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:#FFFFFF;color:var(--ink);font:14px/20px var(--sans)}
a{color:var(--muted);text-decoration:none}a:hover{color:var(--ink)}
:focus-visible{outline:2px solid #C27400;outline-offset:2px}
code{font-family:var(--mono)}
.wrap{max-width:1280px;margin:0 auto;padding:0 32px}
header{border-bottom:1px solid var(--line)}
header .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px;padding-top:16px;padding-bottom:16px}
header img{height:22px;width:auto;display:block}
header nav{margin-left:auto;display:flex;gap:20px}
main.wrap{padding-top:56px;padding-bottom:40px;display:flex;flex-direction:column;gap:40px}
.intro{max-width:680px;display:flex;flex-direction:column;gap:16px}
h1{margin:0;font:600 clamp(28px,6vw,39px)/1.13 var(--head);letter-spacing:-0.02em}
.intro p{margin:0;font-size:16px;line-height:24px;color:var(--muted)}
.intro .agent{font-size:13px;line-height:20px}.intro .agent code{font-size:12px;color:var(--ink);white-space:nowrap}
form{display:flex;flex-wrap:wrap;align-items:flex-end;gap:16px 32px}
fieldset{border:0;margin:0;padding:0;min-width:0;display:flex;flex-direction:column;gap:8px}
legend{padding:0;margin-bottom:8px;font-size:13px;font-weight:500;color:var(--muted)}
.seg{display:flex;flex-wrap:wrap;gap:2px;padding:3px;border-radius:10px;background:var(--soft)}
.seg label{position:relative;display:flex}
.seg input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}
.seg span{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border-radius:7px;font-weight:500;font-size:13px;color:var(--muted);white-space:nowrap;transition:background-color 150ms ease-out,color 150ms ease-out}
.seg label:hover span{color:var(--ink)}
.seg input:checked+span{background:#FFFFFF;color:var(--ink);box-shadow:0 0 0 1px var(--edge)}
.seg input:focus-visible+span{outline:2px solid #C27400;outline-offset:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:32px}
.model{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#FFFFFF}
.frame{flex:1;overflow:hidden}
.frame iframe{display:block;width:600px;border:0;zoom:0.6366}
.meta{padding:20px;display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--line)}
.name{display:flex;align-items:center;gap:10px}
h2{margin:0;font:600 20px/28px var(--head)}
.id{padding:2px 8px;border-radius:6px;background:var(--soft);font-size:12px;line-height:20px;color:var(--muted)}
.meta p{margin:0;color:var(--muted)}
.cmdrow{display:grid;gap:8px}
.cmd{min-width:0;display:flex;align-items:center;min-height:40px;padding:0 12px;border-radius:8px;background:var(--soft);font-size:12px;line-height:20px;white-space:nowrap;overflow-x:auto;scrollbar-width:none;user-select:all}
.prompt{color:#71717A;margin-right:8px;user-select:none}
button{min-width:84px;min-height:40px;padding:0 14px;border:1px solid var(--edge);border-radius:8px;background:#FFFFFF;color:var(--ink);font:500 13px/20px var(--sans);cursor:pointer;transition:background-color 150ms ease-out}
button:hover{background:var(--soft)}
.own{display:flex;flex-direction:column;justify-content:flex-end;gap:12px;padding:24px;border:1px dashed #A1A1AA;border-radius:12px;min-height:360px}
.own p{margin:0;color:var(--muted)}
footer{border-top:1px solid var(--line)}
footer .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 24px;padding-top:20px;padding-bottom:28px;font-size:13px;color:var(--muted)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:640px){.wrap{padding-left:16px;padding-right:16px}main.wrap{padding-top:32px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<header><div class="wrap">
  <img src="assets/sendkora-logo-color.png" alt="Sendkora" width="125" height="22">
  <span style="color:var(--muted)">Modèles d'e-mail</span>
  <nav aria-label="Liens"><a href="https://github.com/sendkora/sendkora-sdk/tree/main/packages/templates#readme">Documentation</a><a href="https://github.com/sendkora/sendkora-sdk">GitHub</a></nav>
</div></header>
<main class="wrap">
  <section class="intro">
    <h1>Cinq modèles d'e-mail, à vos couleurs</h1>
    <p>Chaque modèle fixe l'en-tête, le corps, le pied de page et la place du logo. Sendkora le met aux couleurs et aux polices de votre app. Copiez sa commande pour la CLI, ou donnez son nom à votre agent.</p>
    <p class="agent">Pour un agent : <code>bunx @sendkora/cli templates --json</code> liste les modèles et leurs contenus.</p>
  </section>
  <form id="controls" aria-label="Réglages de l'aperçu">
    <fieldset><legend>Contenu</legend><div class="seg">${radios(
      "content",
      CONTENTS.map((c) => [c, CONTENT_NAMES[c]]),
      "verification-code",
    )}</div></fieldset>
    <fieldset><legend>Marque</legend><div class="seg">${radios("brand", Object.entries(BRAND_NAMES), "sendkora")}</div></fieldset>
    <fieldset><legend>Thème</legend><div class="seg">${radios(
      "scheme",
      [
        ["light", "Clair"],
        ["dark", "Sombre"],
      ],
      "light",
    )}</div></fieldset>
  </form>
  <section class="grid" aria-label="Modèles">
${cards}
<article class="own">
  <h2>Votre propre modèle</h2>
  <p>Partez du code d'un des cinq : il est copié dans <code>emails/</code> et vous le changez comme vous voulez. Un composant React Email écrit par vous s'envoie de la même façon.</p>
  <div class="cmdrow">
    <code class="cmd"><span class="prompt" aria-hidden="true">$</span><span id="cmd-add">bunx @sendkora/cli add card</span></code>
    <button type="button" data-copy="cmd-add" aria-label="Copier la commande pour copier un modèle">Copier</button>
  </div>
</article>
  </section>
  <p class="sr" id="status" aria-live="polite"></p>
</main>
<footer><div class="wrap">
  <span>Sendkora SDK, licence MIT</span>
  <span>Apple Mail et iOS affichent les polices de la marque. Gmail et Outlook prennent la police du système.</span>
</div></footer>
<script>
const H=${JSON.stringify(heights)};
const BG=${JSON.stringify(backgrounds)};
const form=document.getElementById("controls");
const frames=[...document.querySelectorAll("iframe[data-model]")];
form.addEventListener("change",()=>{
  const c=form.content.value,b=form.brand.value,s=form.scheme.value;
  for(const f of frames){const m=f.dataset.model,k=m+"/"+c+"-"+b+"-"+s;f.src="e/"+k+".html";f.height=f.dataset.h=H[k];f.parentElement.style.background=BG[m+"-"+b+"-"+s];}
});
const fit=()=>{for(const f of frames)f.style.zoom=f.parentElement.clientWidth/600;};
new ResizeObserver(fit).observe(document.querySelector(".grid"));
const status=document.getElementById("status");
for(const b of document.querySelectorAll("[data-copy]"))b.addEventListener("click",async()=>{
  const code=document.getElementById(b.dataset.copy);
  try{await navigator.clipboard.writeText(code.textContent);b.textContent="Copié";status.textContent="Commande copiée";}
  catch{getSelection().selectAllChildren(code);b.textContent="Sélectionnée";status.textContent="Copie refusée : la commande est sélectionnée, copiez-la au clavier";}
  setTimeout(()=>{b.textContent="Copier";},2000);
});
</script>
</body>
</html>
`;
writeFileSync(join(out, "index.html"), page);
console.log(
  `gallery: ${Object.keys(heights).length} emails, index.html ${(page.length / 1024).toFixed(1)} KB`,
);
