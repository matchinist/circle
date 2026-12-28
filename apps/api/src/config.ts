export function loadConfig(env = process.env) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const demoPassword = env.DEMO_PASSWORD || undefined;
  if (demoPassword && demoPassword.length < 12) throw new Error("DEMO_PASSWORD must be at least 12 characters");
  return {
    databaseUrl: env.DATABASE_URL,
    demoPassword,
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "127.0.0.1",
    // The built web app to serve. Unset in development, where Vite serves it.
    webDir: env.WEB_DIR,
    // Set only behind a reverse proxy, so rate limits see the visitor's address and not the proxy's.
    trustProxy: env.TRUST_PROXY === "true",
  };
}

export function loadMailConfig(env = process.env) {
  const { SMTP_URL, MAIL_FROM } = env;
  // Render provides its own address, so APP_URL is only needed for a custom domain.
  const APP_URL = env.APP_URL || env.RENDER_EXTERNAL_URL;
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
