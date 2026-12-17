import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { Pool } from "pg";
import { config } from "dotenv";

config({ path: resolve(process.cwd(), "../.env"), quiet: true });
const sourcePath = resolve(process.env.SOURCE_SQLITE_PATH ?? "data/enterprise.db");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required; set it to the target PostgreSQL database");

const tables = [
  "categories",
  "users",
  "warehouses",
  "products",
  "partners",
  "sales",
  "purchases",
  "stock",
  "purchase_items",
  "sale_items",
  "sale_payments",
  "movements",
  "stock_transfers",
  "stock_transfer_items",
  "inventory_counts",
  "inventory_count_items",
  "finance_operations",
];
const sqlite = new DatabaseSync(sourcePath, { readOnly: true });
const pool = new Pool({ connectionString: databaseUrl, max: 1 });

try {
  const target = await pool.connect();
  try {
    await target.query("BEGIN");
    const schema = new URL(databaseUrl).searchParams.get("schema") ?? "public";
    await target.query("SELECT set_config('search_path',quote_ident($1),true)", [schema]);
    await target.query("SET LOCAL TIME ZONE 'UTC'");
    const existing = await target.query(
      `SELECT table_name FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name = ANY($1)
      AND table_name <> '_prisma_migrations'`,
      [tables],
    );
    for (const { table_name: table } of existing.rows) {
      const { rows } = await target.query(`SELECT EXISTS (SELECT 1 FROM "${table}" LIMIT 1) AS has_rows`);
      if (rows[0].has_rows)
        throw new Error(`Target table ${table} is not empty; import stopped without changing it`);
    }
    if (existing.rowCount !== tables.length) throw new Error("Apply the PostgreSQL migrations before importing");

    const counts = {};
    for (const table of tables) {
      const rows = sqlite.prepare(`SELECT * FROM "${table}"`).all();
      counts[table] = rows.length;
      if (!rows.length) continue;
      const columns = Object.keys(rows[0]);
      const quotedColumns = columns.map((column) => '"' + column.replaceAll('"', '""') + '"').join(", ");
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
      const insert = `INSERT INTO "${table}" (${quotedColumns}) VALUES (${placeholders})`;
      for (const row of rows) {
        const values = columns.map((column) => {
          const value = row[column];
          if (table === "users" && column === "email" && typeof value === "string")
            return value.trim().toLowerCase();
          return column === "active" && value !== null ? Boolean(value) : value;
        });
        await target.query(insert, values);
      }
      if (columns.includes("id")) {
        await target.query(
          `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), COALESCE((SELECT MAX(id) FROM "${table}"), 1), EXISTS (SELECT 1 FROM "${table}"))`,
        );
      }
    }
    await target.query(`UPDATE sales AS s SET completed_at=COALESCE(
      (SELECT MIN(created_at) FROM movements WHERE type='sale' AND document=s.number),s.created_at
    ) WHERE status='completed' AND completed_at IS NULL`);
    await target.query("COMMIT");
    console.log(
      `SQLite import complete (${Object.values(counts).reduce((sum, count) => sum + count, 0)} rows across ${tables.length} tables).`,
    );
  } catch (error) {
    await target.query("ROLLBACK");
    throw error;
  } finally {
    target.release();
  }
} finally {
  sqlite.close();
  await pool.end();
}
