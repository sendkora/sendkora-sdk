/*
 * The pages behind Sendkora's unsubscribe links, as plain React forms. They post to the page
 * itself by default, where `mail.preferences.handle(request)` saves and redirects back, so they
 * work without JavaScript and in any framework. A React 19 action can be passed instead.
 */
import type { CategoryState, PreferenceState } from "@sendkora/core";
import type { ReactElement, ReactNode } from "react";

export type Locale = "en" | "fr";

/** What the person reads for each category id; the id itself when left out. */
export type CategoryLabels = Record<string, { label: string; description?: string }>;

type FormAction = string | ((form: FormData) => void | Promise<void>);

export interface PreferenceCenterProps {
  /** `await mail.preferences.get(token)`. */
  state: PreferenceState;
  labels?: CategoryLabels;
  /** Default "en". */
  locale?: Locale;
  /** Shows that the choices were saved: the page has `saved=1` after a post. */
  saved?: boolean;
  /** Where the form posts: the page itself by default. */
  action?: FormAction;
  /** Without the built-in stylesheet: style the `sk-*` classes yourself. */
  unstyled?: boolean;
}

export interface UnsubscribeProps extends PreferenceCenterProps {
  /** A link to every preference, shown once the person is unsubscribed. */
  manageUrl?: string;
}

export const strings = {
  en: {
    title: "Your email preferences",
    intro: (address: string) => `Choose the emails ${address} receives.`,
    categories: "Email categories",
    required: "Always sent",
    save: "Save",
    saved: "Your preferences are saved.",
    ask: (label: string) => `Unsubscribe from “${label}”?`,
    askIntro: (address: string) => `${address} will stop receiving these emails.`,
    unsubscribe: "Unsubscribe",
    done: "You are unsubscribed",
    doneIntro: (label: string, address: string) => `${address} will no longer receive “${label}”.`,
    resubscribe: "Subscribe again",
    back: "You are subscribed again.",
    manage: "Manage all my preferences",
    locked: (label: string) =>
      `“${label}” emails are needed for your account: they cannot be turned off.`,
  },
  fr: {
    title: "Vos préférences d’e-mail",
    intro: (address: string) => `Choisissez les e-mails que reçoit ${address}.`,
    categories: "Catégories d’e-mails",
    required: "Toujours envoyé",
    save: "Enregistrer",
    saved: "Vos préférences sont enregistrées.",
    ask: (label: string) => `Se désinscrire de « ${label} » ?`,
    askIntro: (address: string) => `${address} ne recevra plus ces e-mails.`,
    unsubscribe: "Me désinscrire",
    done: "Désinscription confirmée",
    doneIntro: (label: string, address: string) => `${address} ne recevra plus « ${label} ».`,
    resubscribe: "Me réinscrire",
    back: "Votre inscription est rétablie.",
    manage: "Gérer toutes mes préférences",
    locked: (label: string) =>
      `Les e-mails « ${label} » sont indispensables à votre compte : ils ne peuvent pas être désactivés.`,
  },
} satisfies Record<Locale, Record<string, unknown>>;

// Colours come from the page (currentColor), so the forms suit light and dark themes alike;
// --sk-brand sets the button and checkbox colour.
export const css = `
.sk-prefs{max-width:32rem;margin:0 auto;padding:24px 16px;box-sizing:border-box;font:inherit;line-height:1.5;color:inherit}
.sk-prefs *{box-sizing:border-box}
.sk-prefs h1{margin:0 0 8px;font-size:1.5rem;line-height:1.25;font-weight:600}
.sk-prefs p{margin:0 0 16px}
.sk-muted{opacity:.72}
.sk-status{padding:12px 16px;border-radius:8px;border:1px solid rgba(127,127,127,.35)}
.sk-list{margin:0 0 24px;padding:0;border:0}
.sk-list legend{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.sk-row{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-top:1px solid rgba(127,127,127,.25);min-height:44px;cursor:pointer}
.sk-row:last-child{border-bottom:1px solid rgba(127,127,127,.25)}
.sk-row input{width:20px;height:20px;margin:2px 0 0;flex:none;accent-color:var(--sk-brand,#0f766e)}
.sk-row input:disabled{cursor:not-allowed}
.sk-text{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere}
.sk-badge{font-size:.875rem}
.sk-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.sk-button{min-height:44px;padding:10px 18px;border-radius:8px;border:1px solid var(--sk-brand,#0f766e);background:var(--sk-brand,#0f766e);color:var(--sk-on-brand,#fff);font:inherit;font-weight:500;cursor:pointer}
.sk-button.sk-secondary{background:transparent;color:inherit;border-color:rgba(127,127,127,.5)}
.sk-prefs a{color:inherit}
.sk-prefs :focus-visible{outline:2px solid var(--sk-brand,#0f766e);outline-offset:2px}
`;

const Style = ({ unstyled }: { unstyled?: boolean }) => (unstyled ? null : <style>{css}</style>);

const labelOf = (labels: CategoryLabels | undefined, id: string) => labels?.[id]?.label ?? id;

function Page({ unstyled, children }: { unstyled?: boolean; children: ReactNode }) {
  return (
    <div className="sk-prefs">
      <Style unstyled={unstyled} />
      {children}
    </div>
  );
}

function Row({
  category,
  labels,
  t,
}: {
  category: CategoryState;
  labels?: CategoryLabels;
  t: (typeof strings)["en"];
}) {
  const description = labels?.[category.id]?.description;
  return (
    <label className="sk-row">
      {category.required ? null : <input type="hidden" name="category" value={category.id} />}
      <input
        type="checkbox"
        name="subscribed"
        value={category.id}
        defaultChecked={category.subscribed}
        disabled={category.required}
      />
      <span className="sk-text">
        <span>{labelOf(labels, category.id)}</span>
        {description ? <span className="sk-muted">{description}</span> : null}
        {category.required ? <span className="sk-muted sk-badge">{t.required}</span> : null}
      </span>
    </label>
  );
}

/** Every category with a checkbox; required ones are shown, checked and locked. */
export function PreferenceCenter({
  state,
  labels,
  locale = "en",
  saved,
  action,
  unstyled,
}: PreferenceCenterProps): ReactElement {
  const t = strings[locale];
  return (
    <Page unstyled={unstyled}>
      <form method="post" action={action}>
        <h1>{t.title}</h1>
        <p className="sk-muted">{t.intro(state.address)}</p>
        {saved ? (
          <p className="sk-status" role="status">
            {t.saved}
          </p>
        ) : null}
        <fieldset className="sk-list">
          <legend>{t.categories}</legend>
          {state.categories.map((category) => (
            <Row key={category.id} category={category} labels={labels} t={t} />
          ))}
        </fieldset>
        <div className="sk-actions">
          <button type="submit" className="sk-button">
            {t.save}
          </button>
        </div>
      </form>
    </Page>
  );
}

/**
 * The page of an email's unsubscribe link: asks before turning the link's category off (mail
 * scanners open links, so a visit alone changes nothing), then offers to subscribe again.
 * A link without a category shows the preference center.
 */
export function Unsubscribe(props: UnsubscribeProps): ReactElement {
  const { state, labels, locale = "en", saved, action, unstyled, manageUrl } = props;
  const t = strings[locale];
  const category = state.categories.find((each) => each.id === state.category);
  if (!category) return <PreferenceCenter {...props} />;
  const label = labelOf(labels, category.id);
  const manage = manageUrl ? <a href={manageUrl}>{t.manage}</a> : null;

  if (category.required)
    return (
      <Page unstyled={unstyled}>
        <h1>{t.title}</h1>
        <p>{t.locked(label)}</p>
        {manage}
      </Page>
    );

  if (category.subscribed)
    return (
      <Page unstyled={unstyled}>
        <form method="post" action={action}>
          <h1>{t.ask(label)}</h1>
          {saved ? (
            <p className="sk-status" role="status">
              {t.back}
            </p>
          ) : null}
          <p className="sk-muted">{t.askIntro(state.address)}</p>
          <input type="hidden" name="category" value={category.id} />
          <div className="sk-actions">
            <button type="submit" className="sk-button">
              {t.unsubscribe}
            </button>
            {manage}
          </div>
        </form>
      </Page>
    );

  return (
    <Page unstyled={unstyled}>
      <form method="post" action={action}>
        <h1 role="status">{t.done}</h1>
        <p className="sk-muted">{t.doneIntro(label, state.address)}</p>
        <input type="hidden" name="category" value={category.id} />
        <input type="hidden" name="subscribed" value={category.id} />
        <div className="sk-actions">
          <button type="submit" className="sk-button sk-secondary">
            {t.resubscribe}
          </button>
          {manage}
        </div>
      </form>
    </Page>
  );
}
