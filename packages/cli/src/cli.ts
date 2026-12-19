import { parseArgs } from "node:util";
import { add } from "./commands/add.ts";
import { doctor } from "./commands/doctor.ts";
import { preview } from "./commands/preview.ts";
import { templates } from "./commands/templates.ts";
import { use } from "./commands/use.ts";

export interface Io {
  cwd: string;
  out(s: string): void;
  err(s: string): void;
  /** Tests replace Mailpit's HTTP API. */
  fetch?: typeof fetch;
}

const HELP = `sendkora <command>

  templates [--json]     List the five email layouts
  use <template>         Pick a layout; creates sendkora.config.ts from your CSS
  add <template>         Copy a layout into your app to change it (--force replaces)
  preview [content]      Send the example emails to Mailpit (--to <address>)
  doctor                 Check the configuration, theme, logo and Mailpit
  help                   Show this help

Gallery: https://sendkora.github.io/sendkora-sdk/`;

/** Runs one command and returns its exit code; bin.ts wires it to the process. */
export async function run(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
  const [command, arg] = parsed.positionals;
  switch (command) {
    case "templates":
      return templates(parsed.values.json === true, io);
    case "use":
      return use(arg, io);
    case "add":
      return add(arg, parsed.values.force === true, io);
    case "preview":
      return preview(arg, parsed.values.to, io);
    case "doctor":
      return doctor(io);
    case undefined:
    case "help":
      io.out(HELP);
      return 0;
    default:
      io.err(`Unknown command "${command}".\n\n${HELP}`);
      return 1;
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      force: { type: "boolean" },
      help: { type: "boolean" },
      to: { type: "string" },
    },
  });
}
