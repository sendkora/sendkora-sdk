import { defineConfig } from "tsdown";

// One entry per provider: an app loads only the providers it imports.
export default defineConfig({
  entry: [
    "src/index.ts",
    "src/browser.ts",
    "src/testing.ts",
    "src/pg-boss.ts",
    "src/providers/test.ts",
    "src/providers/zeptomail.ts",
    "src/providers/emailit.ts",
    "src/providers/ses.ts",
    "src/providers/brevo.ts",
    "src/providers/mailgun.ts",
    "src/providers/resend.ts",
    "src/providers/smtp.ts",
  ],
});
