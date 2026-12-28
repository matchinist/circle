import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { connect } from "./db.ts";

const config = loadConfig();
const sql = connect(config.databaseUrl);
const app = buildApp({ sql, devAuth: config.devAuth, logger: true });
app.addHook("onClose", () => sql.end());

for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

// Dev auth lets anyone sign in as anyone, so never expose it beyond this machine.
await app.listen({ port: config.port, host: config.devAuth ? "127.0.0.1" : "0.0.0.0" });
