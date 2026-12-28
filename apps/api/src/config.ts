export function loadConfig(env = process.env) {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const devAuth = env.DEV_AUTH === "true";
  if (devAuth && env.NODE_ENV === "production") throw new Error("DEV_AUTH must not be enabled in production");
  return { databaseUrl: env.DATABASE_URL, port: Number(env.PORT ?? 3000), devAuth };
}
