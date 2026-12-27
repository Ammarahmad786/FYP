// Outgoing email. With SMTP_URL set, mail is sent for real. Without it, development prints the
// message to the API log so password resets can still be tried; production refuses quietly, and
// the sign-in screen tells people that reset emails are off (see /v1/auth/config).

import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./config";

export type EmailDelivery = "smtp" | "console" | "off";

export function emailDelivery(): EmailDelivery {
  const e = env();
  if (e.SMTP_URL) return "smtp";
  return e.NODE_ENV === "production" ? "off" : "console";
}

let transport: Transporter | null = null;

export async function sendMail(mail: { to: string; subject: string; text: string; html?: string }) {
  const mode = emailDelivery();
  if (mode === "off") return;
  if (mode === "console") {
    console.log(`\n── email (SMTP_URL is not set) ──\nto: ${mail.to}\nsubject: ${mail.subject}\n\n${mail.text}\n────\n`);
    return;
  }
  transport ??= nodemailer.createTransport(env().SMTP_URL);
  await transport.sendMail({ from: env().MAIL_FROM, ...mail });
}
