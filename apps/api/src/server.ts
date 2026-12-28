import { buildApp } from "./app.ts";
import { loadConfig, loadMailConfig } from "./config.ts";
import { connect } from "./db.ts";
import { consoleMailer, smtpMailer } from "./mailer.ts";
import { migrate } from "./migrations.ts";

const config = loadConfig();
const mail = loadMailConfig();
const sql = connect(config.databaseUrl);
await migrate(sql);
const app = buildApp({
  sql,
  appUrl: mail.appUrl,
  mailer: mail.smtp ? smtpMailer(mail.smtp.url, mail.smtp.from) : consoleMailer,
  trustProxy: config.trustProxy,
  webDir: config.webDir,
  logger: true,
});
app.addHook("onClose", () => sql.end());

for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ port: config.port, host: config.host });
