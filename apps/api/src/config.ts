export function loadConfig(env = process.env) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  return {
    databaseUrl: env.DATABASE_URL,
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "127.0.0.1",
    // Set only behind a reverse proxy, so rate limits see the visitor's address and not the proxy's.
    trustProxy: env.TRUST_PROXY === "true",
  };
}

export function loadMailConfig(env = process.env) {
  const { APP_URL, SMTP_URL, MAIL_FROM } = env;
  if (!APP_URL) throw new Error("APP_URL is required: the web app's address, used in sign-in links");
  if (SMTP_URL) {
    if (!MAIL_FROM) throw new Error("MAIL_FROM is required with SMTP_URL");
    return { appUrl: APP_URL, smtp: { url: SMTP_URL, from: MAIL_FROM } };
  }
  // Printing links to the log is only safe on a developer's machine, so it has to be asked for.
  if (env.MAIL_TO_CONSOLE !== "true" || env.NODE_ENV === "production") {
    throw new Error("Set SMTP_URL and MAIL_FROM, or MAIL_TO_CONSOLE=true for local development");
  }
  return { appUrl: APP_URL, smtp: undefined };
}
