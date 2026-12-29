import { createSendkora } from "@sendkora/core";
import {
  type ContentId,
  contents,
  createEmails,
  examples,
  type SendkoraConfig,
  sendkoraTheme,
} from "@sendkora/templates";
import type { Io } from "../cli.ts";
import { findConfig } from "../config.ts";
import { loadConfig } from "../load.ts";

export const MAILPIT = "http://localhost:8025";
const IDS = Object.keys(contents) as ContentId[];
const PREVIEWED = IDS.filter((id) => id !== "custom");

const FUNCTIONS = {
  "verification-code": "verificationCode",
  "magic-link": "magicLink",
  "reset-password": "resetPassword",
  invitation: "invitation",
  welcome: "welcome",
  custom: "custom",
} as const;

export const mailpitDown = (url: string) =>
  `Mailpit is not answering at ${url}. Start it: docker run -p 8025:8025 -p 1025:1025 axllent/mailpit`;

export async function mailpitAnswers(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    return (await fetchImpl(`${url}/api/v1/info`)).ok;
  } catch {
    return false;
  }
}

/** Mailpit's HTML check of the email it just received: its score and what costs the most. */
async function htmlCheck(fetchImpl: typeof fetch): Promise<string> {
  try {
    const answer = await fetchImpl(`${MAILPIT}/api/v1/message/latest/html-check`);
    const { Total, Warnings } = (await answer.json()) as {
      Total: { Supported: number };
      Warnings: { Title: string }[];
    };
    const costly = Warnings.slice(0, 3).map((warning) => warning.Title);
    return `: HTML check ${Total.Supported.toFixed(1)}%, most costly: ${costly.join(", ")}`;
  } catch {
    return ""; // Only information: the email is in Mailpit all the same.
  }
}

/** Sends the example contents to Mailpit with the app's model and theme. */
export async function preview(
  id: string | undefined,
  to: string | undefined,
  io: Io,
): Promise<number> {
  if (id && !(IDS as string[]).includes(id)) {
    io.err(`Unknown content "${id}". Use one of: ${IDS.join(", ")}.`);
    return 1;
  }
  const fetchImpl = io.fetch ?? fetch;
  if (!(await mailpitAnswers(MAILPIT, fetchImpl))) {
    io.err(mailpitDown(MAILPIT));
    return 1;
  }
  const path = findConfig(io.cwd);
  let config: SendkoraConfig;
  try {
    config = path
      ? await loadConfig(path, "preview")
      : { template: "letter", theme: sendkoraTheme };
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
  const locale = config.locale ?? "en";
  const emails = createEmails(config);
  const mail = createSendkora({ mode: "development", mailpit: { url: MAILPIT, fetch: fetchImpl } });
  const theme = typeof config.theme.name === "string" ? config.theme.name : "Sendkora";
  for (const content of id ? [id as ContentId] : PREVIEWED) {
    const props = examples[locale][content] as never;
    const element = emails[FUNCTIONS[content]](props);
    const { error } = await mail.send({
      from: `${theme} <preview@sendkora.test>`,
      to: to ?? "preview@sendkora.test",
      subject: `[${content}] ${theme}`,
      react: element,
    });
    if (error) {
      io.err(`${content}: ${error.message}`);
      return 1;
    }
    io.out(`Sent ${content}${await htmlCheck(fetchImpl)}`);
  }
  io.out(`Open ${MAILPIT} to see them.`);
  return 0;
}
