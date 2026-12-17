import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Pool } from "pg";
import { execute, parseOperation } from "../src/ledger/contract.ts";
import { migrate } from "../src/ledger/schema.ts";
import { sqliteHandlers } from "../src/ledger/sqlite.ts";

const target = process.env.POSTGRES_TEST_URL;

test(
  "SQLite import preserves documents, journal, payment totals and IDs in an isolated PostgreSQL schema",
  {
    skip: !target && "Set POSTGRES_TEST_URL to a disposable PostgreSQL database",
    timeout: 90000,
  },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-import-"));
    const file = join(dir, "test.db");
    const schema = "pulse_import_" + randomUUID().replaceAll("-", "");
    const database = new URL(target);
    database.searchParams.set("schema", schema);
    const pool = new Pool({ connectionString: target, max: 1 });
    await pool.query('CREATE SCHEMA "' + schema + '"');
    t.after(async () => {
      await pool.query('DROP SCHEMA "' + schema + '" CASCADE');
      await pool.end();
      rmSync(dir, { recursive: true, force: true });
    });
    const sql = new DatabaseSync(file);
    migrate(sql);
    const handlers = sqliteHandlers(sql);
    const actor = { id: 1, name: "Operator", email: "operator@example.invalid", role: "admin" };
    const post = (path, input) => execute(handlers, parseOperation("POST", path, actor.role, input), actor);
    const { name: category } = post("/categories", { name: "Секция" });
    const { id: warehouseId } = post("/warehouses", {
      name: "Площадка",
      address: "Учебная зона",
      responsible: "Оператор",
    });
    const { id: productId } = post("/products", {
      sku: "TEST-1",
      name: "Тестовый товар",
      category,
      purchase_price: 1,
      sale_price: 2.55,
    });
    const { id: clientId } = post("/partners", { type: "client", name: "Тестовый заказчик" });
    const { id: supplierId } = post("/partners", { type: "supplier", name: "Тестовый поставщик" });
    const purchase = post("/purchases", {
      supplierId,
      warehouseId,
      items: [{ productId, quantity: 10, price: 1 }],
    });
    post("/purchases/" + purchase.id + "/receive", { revision: purchase.revision });
    const sale = post("/sales", {
      clientId,
      warehouseId,
      items: [{ productId, quantity: 2 }],
      initialPayment: 1.55,
    });
    post("/writeoffs", { warehouseId, reason: "Тестовая причина", items: [{ productId, quantity: 1 }] });
    // Legacy databases dated the posting via its movements only.
    sql.exec(
      "UPDATE sales SET completed_at=NULL, created_at='2025-01-01 01:00:00'; UPDATE movements SET created_at='2025-01-02 02:00:00' WHERE type='sale'",
    );
    sql.close();
    const run = (script) =>
      spawnSync("npm", ["run", script, "-w", "backend"], {
        cwd: new URL("../..", import.meta.url),
        env: { ...process.env, DATABASE_URL: database.toString(), SOURCE_SQLITE_PATH: file },
        encoding: "utf8",
      });
    for (const script of ["db:migrate:deploy", "db:import-sqlite"]) {
      const step = run(script);
      assert.equal(step.status, 0, step.stdout + step.stderr);
    }
    const get = async (statement) => (await pool.query(statement.replaceAll("$schema", '"' + schema + '"'))).rows;
    const [record] = await get("SELECT id,total,paid_amount,completed_at FROM $schema.sales");
    assert.equal(record.id, sale.id);
    assert.equal(record.total, 5.1);
    assert.equal(record.paid_amount, 1.55);
    assert.equal(record.completed_at.toISOString(), "2025-01-02T02:00:00.000Z");
    assert.deepEqual(await get("SELECT quantity FROM $schema.stock"), [{ quantity: 7 }]);
    assert.deepEqual(await get("SELECT amount FROM $schema.sale_payments"), [{ amount: 1.55 }]);
    assert.deepEqual(await get("SELECT reason FROM $schema.movements WHERE type='writeoff'"), [
      { reason: "Тестовая причина" },
    ]);
    assert.deepEqual(await get("INSERT INTO $schema.categories(name) VALUES ('Вторая') RETURNING id"), [
      { id: 2 },
    ]);
    const duplicate = run("db:import-sqlite");
    assert.notEqual(duplicate.status, 0);
    assert.match(duplicate.stderr, /not empty/);
    assert.equal((await get("SELECT id FROM $schema.sales")).length, 1);
    assert.equal((await get("SELECT id FROM $schema.categories")).length, 2);
  },
);
