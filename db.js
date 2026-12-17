import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const url = process.env.DATABASE_URL?.trim() || "sqlite:///spanmint.sqlite";
let query;
if (/^postgres(ql)?:\/\//.test(url)) {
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
}
export { query };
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
])
  await query("CREATE TABLE IF NOT EXISTS " + schema);
await query("CREATE INDEX IF NOT EXISTS trace_time ON traces(project,ts)");

// Keep potentially large prompts and span lists off the overview response.
export const summarySQL = url.startsWith("sqlite:")
  ? "json_remove(body,'$.input','$.output','$.metadata','$.spans')"
  : "(body::jsonb - ARRAY['input','output','metadata','spans'])::text";
