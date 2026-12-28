import { loadConfig } from "./config.ts";
import { connect } from "./db.ts";
import { migrate } from "./migrations.ts";

const sql = connect(loadConfig().databaseUrl);
await migrate(sql);
await sql.end();
console.log("Migrations applied");
