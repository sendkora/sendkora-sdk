import { plural } from "../format.ts";

const minutes = (n: number) => plural(n, "minute", "minutes");
const days = (n: number) => plural(n, "day", "days");

export const en = {
  fallback: "Button not working? Paste this link into your browser:",
  unsubscribe: "Unsubscribe",
  requestedAt: "Requested\u00a0on",
  device: "Device",
  location: "Location",
  time: "Time",
  address: "Address",
  yourCode: "Your code",
  teamLabel: "team",
  codeLabel: "code",
  verificationCode: {
    label: "Verification code",
    title: "Your verification code",
    intro: (app: string) => `Enter this code in ${app} to confirm your email address.`,
    expiry: (n: number) => `This code expires in ${minutes(n)}.`,
    preview: (app: string, code: string) => `${code} is your ${app} code`,
    note: "If you did not ask for this code, ignore this email.",
    reason: "You are receiving this email because a code was requested for this address.",
  },
  magicLink: {
    label: "Sign-in link",
    title: (app: string) => `Sign in to ${app}`,
    intro: (n: number) =>
      `Click the button to sign in. The link works for ${minutes(n)} and only once.`,
    button: "Sign in",
    rowsTitle: "Request received from",
    preview: (app: string) => `Your ${app} sign-in link`,
    note: "Wasn't you? Ignore this email: without this link, nobody can sign in.",
    reason: "You are receiving this email because a sign-in was requested for this address.",
  },
  resetPassword: {
    label: "Password reset",
    title: "Choose a new password",
    intro: (app: string, n: number) =>
      `You asked to change the password of your ${app} account. This link works for ${minutes(n)}.`,
    button: "Choose a password",
    preview: (app: string) => `Reset your ${app} password`,
    note: "Didn't ask for anything? Ignore this email: your current password still works.",
    reason: "You are receiving this email because a new password was requested for this address.",
  },
  invitation: {
    label: "Invitation",
    title: (inviter: string, team: string) => `${inviter} invited you to ${team}`,
    intro: (app: string, n: number) =>
      `Join the team on ${app}. The invitation expires in ${days(n)}.`,
    detail: (members?: number, role?: string) =>
      [
        members === undefined ? "" : plural(members, "member", "members"),
        role ? `proposed role: ${role}` : "",
      ]
        .filter(Boolean)
        .join(", "),
    button: "Accept the invitation",
    sentBy: "Sent by",
    preview: (inviter: string, team: string) => `${inviter} invited you to ${team}`,
    note: "Don't know this person? Ignore this email: nothing changes without your consent.",
    reason: (email?: string, team?: string) =>
      email ? `This invitation was sent to ${email}.` : `You were invited to ${team}.`,
  },
  welcome: {
    label: "Welcome",
    title: (app: string, user?: string) =>
      user ? `Welcome to ${app}, ${user}` : `Welcome to ${app}`,
    intro: "Your account is ready. Three steps to get started:",
    steps: [
      { title: "Complete your profile", text: "Add a photo and your time zone." },
      { title: "Create your first project", text: "Start from scratch or from a template." },
      { title: "Invite your team", text: "Work together from today." },
    ],
    button: (app: string) => `Open ${app}`,
    preview: (app: string) => `Your ${app} account is ready`,
    note: "A question? Just reply to this email.",
    reason: (app: string) =>
      `You are receiving this email because you just created a ${app} account.`,
  },
  custom: {
    reason: (app: string) => `You are receiving this email from ${app}.`,
  },
};

export type Strings = typeof en;
