/**
 * bun packages/destruction/src/audio/recipients-cli.ts (from platform/, DATABASE_URL set).
 * Prints who to email about audio of inactive projects, as JSON. The connection refuses
 * every write.
 */
import postgres from "postgres";
import { recipientList } from "./recipients";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, connection: { default_transaction_read_only: true } });
try {
  process.stdout.write(`${JSON.stringify(await recipientList(sql, new Date()), null, 2)}\n`);
} finally {
  await sql.end();
}
