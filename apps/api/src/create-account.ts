import { parseArgs } from "node:util";
import { createPasswordAccount } from "./accounts.ts";
import { loadConfig } from "./config.ts";
import { connect } from "./db.ts";
import { migrate } from "./migrations.ts";

const { values } = parseArgs({ options: { email: { type: "string" }, username: { type: "string" } } });
const sql = connect(loadConfig().databaseUrl);
try {
  await migrate(sql);
  const account = await createPasswordAccount(sql, values);
  console.log(`\nUsername: ${account.username}\nPassword: ${account.password}\n\nThe password is shown only now.`);
} finally {
  await sql.end();
}
