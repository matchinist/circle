import { buildApp } from "./app.ts";
import { loadConfig, loadMailConfig } from "./config.ts";
import { connect } from "./db.ts";
import { consoleMailer, smtpMailer } from "./mailer.ts";

const config = loadConfig();
const mail = loadMailConfig();
const sql = connect(config.databaseUrl);
const app = buildApp({
  sql,
  appUrl: mail.appUrl,
  mailer: mail.smtp ? smtpMailer(mail.smtp.url, mail.smtp.from) : consoleMailer,
  trustProxy: config.trustProxy,
  logger: true,
});
app.addHook("onClose", () => sql.end());

for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ port: config.port, host: config.host });
