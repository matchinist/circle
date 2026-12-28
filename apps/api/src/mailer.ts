import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export type Mailer = (mail: Mail) => Promise<void>;

/** Local development: print the message, including its sign-in link, instead of sending it. */
export const consoleMailer: Mailer = async ({ to, subject, text }) => {
  console.log(`\n--- Email to ${to}: ${subject}\n${text}\n---\n`);
};

export function smtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return async (mail) => {
    await transport.sendMail({ from, ...mail });
  };
}
