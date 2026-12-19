import { parseArgs } from "node:util";
import { templates } from "./commands/templates.ts";
import { use } from "./commands/use.ts";

export interface Io {
  cwd: string;
  out(s: string): void;
  err(s: string): void;
}

const HELP = `sendkora <command>

  templates [--json]     List the five email layouts
  use <template>         Pick a layout; creates sendkora.config.ts from your CSS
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
    options: { json: { type: "boolean" }, force: { type: "boolean" }, help: { type: "boolean" } },
  });
}
