import { plural } from "../format.ts";
import type { Strings } from "./en.ts";

const minutes = (n: number) => plural(n, "minute", "minutes");
const days = (n: number) => plural(n, "jour", "jours");

export const fr: Strings = {
  fallback: "Le bouton ne marche pas ? Copiez ce lien dans votre navigateur :",
  unsubscribe: "Se désinscrire",
  requestedAt: "Demandé\u00a0le",
  device: "Appareil",
  location: "Lieu",
  time: "Heure",
  yourCode: "Votre code",
  teamLabel: "équipe",
  codeLabel: "code",
  address: "Adresse",
  verificationCode: {
    label: "Code de vérification",
    title: "Votre code de vérification",
    intro: (app) => `Saisissez ce code dans ${app} pour confirmer votre adresse e-mail.`,
    expiry: (n) => `Ce code expire dans ${minutes(n)}.`,
    preview: (app, code) => `${code} est votre code ${app}`,
    note: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
    reason: "Vous recevez cet e-mail parce qu'un code a été demandé pour cette adresse.",
  },
  magicLink: {
    label: "Lien de connexion",
    title: (app) => `Connectez-vous à ${app}`,
    intro: (n) =>
      `Cliquez sur le bouton pour vous connecter. Le lien est valable ${minutes(n)} et ne sert qu'une fois.`,
    button: "Se connecter",
    rowsTitle: "Demande reçue depuis",
    preview: (app) => `Votre lien de connexion à ${app}`,
    note: "Ce n'était pas vous ? Ignorez cet e-mail : sans ce lien, personne ne peut se connecter.",
    reason: "Vous recevez cet e-mail parce qu'une connexion a été demandée pour cette adresse.",
  },
  resetPassword: {
    label: "Mot de passe oublié",
    title: "Choisissez un nouveau mot de passe",
    intro: (app, n) =>
      `Vous avez demandé à changer le mot de passe de votre compte ${app}. Ce lien est valable ${minutes(n)}.`,
    button: "Choisir un mot de passe",
    preview: (app) => `Changez le mot de passe de votre compte ${app}`,
    note: "Vous n'avez rien demandé ? Ignorez cet e-mail : votre mot de passe actuel reste valable.",
    reason:
      "Vous recevez cet e-mail parce qu'un nouveau mot de passe a été demandé pour cette adresse.",
  },
  invitation: {
    label: "Invitation",
    title: (inviter, team) => `${inviter} vous invite dans ${team}`,
    intro: (app, n) => `Rejoignez l'équipe sur ${app}. L'invitation expire dans ${days(n)}.`,
    detail: (members, role) =>
      [
        members === undefined ? "" : plural(members, "membre", "membres"),
        role ? `rôle proposé : ${role}` : "",
      ]
        .filter(Boolean)
        .join(", "),
    button: "Accepter l'invitation",
    sentBy: "Envoyée par",
    preview: (inviter, team) => `${inviter} vous invite dans ${team}`,
    note: "Vous ne connaissez pas cette personne ? Ignorez cet e-mail : rien ne change sans votre accord.",
    reason: (email, team) =>
      email
        ? `Cette invitation a été envoyée à ${email}.`
        : `Une invitation vous attend dans ${team}.`,
  },
  welcome: {
    label: "Bienvenue",
    title: (app, user) => (user ? `Bienvenue sur ${app}, ${user}` : `Bienvenue sur ${app}`),
    intro: "Votre compte est prêt. Trois étapes pour bien démarrer :",
    steps: [
      { title: "Complétez votre profil", text: "Ajoutez une photo et votre fuseau horaire." },
      { title: "Créez votre premier projet", text: "Partez de zéro ou d'un modèle." },
      { title: "Invitez votre équipe", text: "Travaillez à plusieurs dès aujourd'hui." },
    ],
    button: (app) => `Ouvrir ${app}`,
    preview: (app) => `Votre compte ${app} est prêt`,
    note: "Une question ? Répondez simplement à cet e-mail.",
    reason: (app) => `Vous recevez cet e-mail parce que vous venez de créer un compte ${app}.`,
  },
  custom: {
    reason: (app) => `Vous recevez cet e-mail de ${app}.`,
  },
};
