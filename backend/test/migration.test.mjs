import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate } from "../src/ledger/schema.ts";

test("Existing SQLite books keep IDs, stock movements and original posting dates when upgraded twice", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT,role TEXT,name TEXT,password_hash TEXT,active INTEGER);
    INSERT INTO users VALUES(1,'owner@example.invalid','admin','Owner','',1);
    CREATE TABLE sales(id INTEGER PRIMARY KEY,number TEXT,client_id INTEGER,warehouse_id INTEGER,status TEXT,total REAL,created_at TEXT);
    INSERT INTO sales VALUES(31,'DOC',1,1,'completed',15,'2022-01-03 02:33:19');
    CREATE TABLE movements(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT CHECK(type IN ('receipt','sale','transfer','inventory')),
      product_id INTEGER,warehouse_id INTEGER,quantity INTEGER,document TEXT,created_at TEXT);
    CREATE TABLE products(id INTEGER PRIMARY KEY,name TEXT,category TEXT,active INTEGER);
    INSERT INTO products VALUES(7,'Sample','Test',1);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY,name TEXT);
    INSERT INTO warehouses VALUES(1,'Test');
    INSERT INTO movements VALUES(67,'sale',7,1,-1,'DOC','2022-01-05 03:33:19');
  `);
  migrate(db);
  migrate(db);
  const old = db.prepare("SELECT * FROM movements WHERE id=67").get();
  assert.equal(old.document, "DOC");
  assert.equal(old.quantity, -1);
  assert.equal(old.reason, null);
  assert.equal(db.prepare("SELECT completed_at FROM sales").get().completed_at, old.created_at);
  assert.equal(db.prepare("SELECT revision FROM sales").get().revision, 1);
  assert.equal(db.prepare("SELECT auth_version FROM users").get().auth_version, 0);
  db.exec(
    "INSERT INTO movements(type,product_id,warehouse_id,quantity,document,reason) VALUES ('writeoff',7,1,-2,'W','Damage')",
  );
  assert.equal(db.prepare("SELECT id FROM movements WHERE type='writeoff'").get().id, 68);
  assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});
