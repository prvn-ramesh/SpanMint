import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const url = process.env.DATABASE_URL?.trim() || "sqlite:///spanmint.sqlite";
const isSQLite = !/^postgres(ql)?:\/\//.test(url);
let query, batchUpsertTraces;
if (!isSQLite) {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url });
  query = async (sql, ...values) => {
    let n = 0;
    return (
      await pool.query(
        sql.replaceAll("?", () => "$" + ++n),
        values,
      )
    ).rows;
  };
  batchUpsertTraces = async (items) => {
    if (!items.length) return;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const item of items) {
        await client.query(
          "INSERT INTO traces VALUES($1,$2,$3,$4) ON CONFLICT(project,id) DO UPDATE SET ts=excluded.ts,body=excluded.body",
          [item.project, item.id, item.ts, item.body],
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  };
} else {
  if (!url.startsWith("sqlite:///"))
    throw Error("Expected PostgreSQL or sqlite:/// URL");
  const file = url.slice(10);
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000",
  );
  query = async (sql, ...values) => db.prepare(sql).all(...values);
  let upsertStmt;
  batchUpsertTraces = async (items) => {
    if (!items.length) return;
    upsertStmt ??= db.prepare(
      "INSERT INTO traces VALUES(?,?,?,?) ON CONFLICT(project,id) DO UPDATE SET ts=excluded.ts,body=excluded.body",
    );
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items)
        upsertStmt.run(item.project, item.id, item.ts, item.body);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
}
export { query, batchUpsertTraces, isSQLite };
export const one = async (...args) => (await query(...args))[0];
for (const schema of [
  "users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL)",
  "logins(token TEXT PRIMARY KEY,uid TEXT REFERENCES users,expires BIGINT)",
  "teams(id TEXT PRIMARY KEY,name TEXT,owner TEXT REFERENCES users)",
  "members(team TEXT REFERENCES teams,uid TEXT REFERENCES users,role TEXT,PRIMARY KEY(team,uid))",
  "invites(token TEXT PRIMARY KEY,team TEXT REFERENCES teams,email TEXT,role TEXT,expires BIGINT,UNIQUE(team,email))",
  "projects(id TEXT PRIMARY KEY,team TEXT REFERENCES teams,name TEXT)",
  "keys(id TEXT PRIMARY KEY,project TEXT REFERENCES projects,token TEXT UNIQUE,label TEXT)",
  "traces(project TEXT REFERENCES projects,id TEXT,ts BIGINT,body TEXT,PRIMARY KEY(project,id))",
  "model_prices(model TEXT PRIMARY KEY,input_cost DOUBLE PRECISION NOT NULL,output_cost DOUBLE PRECISION NOT NULL,locked INTEGER NOT NULL DEFAULT 0,source TEXT NOT NULL DEFAULT 'auto')",
  "settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
])
  await query("CREATE TABLE IF NOT EXISTS " + schema);
await query("CREATE INDEX IF NOT EXISTS trace_time ON traces(project,ts)");

// Keep potentially large prompts and span lists off the overview response.
export const summarySQL = url.startsWith("sqlite:")
  ? "json_remove(body,'$.input','$.output','$.metadata','$.spans')"
  : "(body::jsonb - ARRAY['input','output','metadata','spans'])::text";

const retentionDays = Number(process.env.RETENTION_DAYS ?? 90);
if (Number.isFinite(retentionDays) && retentionDays > 0) {
  const prune = () =>
    query("DELETE FROM traces WHERE ts < ?", Date.now() - retentionDays * 86400000).catch(
      (e) => console.error("Retention prune failed:", e),
    );
  prune();
  setInterval(prune, 3600000).unref();
}
