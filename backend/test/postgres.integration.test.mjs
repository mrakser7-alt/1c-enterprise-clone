import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { test } from "node:test";

const targetUrl = process.env.POSTGRES_TEST_URL;

test("ERP API stores authentication, catalog and warehouse workflows in PostgreSQL", {
  timeout: 90_000,
  skip: !targetUrl ? "Set POSTGRES_TEST_URL to a disposable PostgreSQL database" : false
}, async (t) => {
  const schema = `erp_test_${randomUUID().replaceAll("-", "")}`;
  const sqliteDir = mkdtempSync(join(tmpdir(), "erp-postgres-only-"));
  const sqlitePath = join(sqliteDir, "should-not-exist.sqlite");
  const adminPool = new Pool({ connectionString: targetUrl, max: 1 });
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const url = new URL(targetUrl);
  url.searchParams.set("schema", schema);
  const databaseUrl = url.toString();
  const migration = spawnSync("npm", ["run", "db:migrate:deploy", "-w", "backend"], {
    cwd: new URL("../..", import.meta.url),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8"
  });
  assert.equal(migration.status, 0, migration.stdout + migration.stderr);

  const db = new Pool({ connectionString: targetUrl, options: `-c search_path=${schema}` });
  const category = await db.query("INSERT INTO categories(name) VALUES('Synthetic Category') RETURNING id");
  const warehouses = await db.query(`INSERT INTO warehouses(name,address,responsible) VALUES
    ('Synthetic A','Example road 1','QA'),('Synthetic B','Example road 2','QA') RETURNING id`);
  const product = await db.query(`INSERT INTO products(sku,name,category,unit,purchase_price,sale_price,min_stock)
    VALUES('SYN-001','Synthetic item','Synthetic Category','pcs',10,15,1) RETURNING id`);
  const unavailableProduct = await db.query(`INSERT INTO products(sku,name,category,unit,purchase_price,sale_price,min_stock)
    VALUES('SYN-003','Unavailable item','Synthetic Category','pcs',10,15,1) RETURNING id`);
  const client = await db.query("INSERT INTO partners(type,name) VALUES('client','Synthetic client') RETURNING id");
  const supplier = await db.query("INSERT INTO partners(type,name) VALUES('supplier','Synthetic supplier') RETURNING id");
  await db.query("INSERT INTO stock(product_id,warehouse_id,quantity) VALUES($1,$2,10),($1,$3,4)", [product.rows[0].id, warehouses.rows[0].id, warehouses.rows[1].id]);

  const portServer = createServer();
  await new Promise((resolve, reject) => portServer.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const port = portServer.address().port;
  await new Promise((resolve, reject) => portServer.close((error) => error ? reject(error) : resolve()));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, DATABASE_URL: databaseUrl, DATABASE_PATH: sqlitePath, PORT: String(port), JWT_SECRET: "postgres-integration-secret-at-least-32-chars", ADMIN_EMAIL: "admin@example.test", ADMIN_PASSWORD: "postgres-integration-password" },
    stdio: "ignore"
  });
  const base = `http://127.0.0.1:${port}/api`;
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await db.end();
    await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await adminPool.end();
    rmSync(sqliteDir, { recursive: true, force: true });
  });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`API process exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok && (await response.json()).database === "postgresql") { ready = true; break; }
    } catch { /* Wait for Express and Prisma to start. */ }
    await delay(100);
  }
  assert.equal(ready, true);

  const call = (path, { method = "GET", token, body } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const login = await call("/auth/login", { method: "POST", body: { email: "admin@example.test", password: "postgres-integration-password" } });
  assert.equal(login.status, 200);
  const token = (await login.json()).token;
  const usersResponse = await call("/auth/users", { token });
  assert.equal(usersResponse.status, 200);
  const listedUsers = await usersResponse.json();
  assert.ok(listedUsers.some((user) => user.email === "admin@example.test"));
  assert.equal(typeof listedUsers[0].active, "boolean");
  assert.equal((await call("/categories", { token })).status, 200);
  assert.equal((await call("/warehouses", { token })).status, 200);
  assert.equal((await call("/products", { token })).status, 200);
  assert.equal((await call("/partners", { token })).status, 200);
  const newCategoryResponse = await call("/categories", { method: "POST", token, body: { name: "Temporary category" } });
  assert.equal(newCategoryResponse.status, 201);
  const newCategory = await newCategoryResponse.json();
  assert.equal((await call(`/categories/${newCategory.id}`, { method: "PATCH", token, body: { name: "Renamed temporary category" } })).status, 200);
  assert.equal((await call(`/categories/${newCategory.id}`, { method: "DELETE", token })).status, 204);
  const newWarehouseResponse = await call("/warehouses", { method: "POST", token, body: { name: "Temporary warehouse", address: "Example", responsible: "QA" } });
  assert.equal(newWarehouseResponse.status, 201);
  const newWarehouse = await newWarehouseResponse.json();
  assert.equal((await call(`/warehouses/${newWarehouse.id}`, { method: "PATCH", token, body: { name: "Renamed warehouse", address: "Example", responsible: "QA" } })).status, 200);
  assert.equal((await call(`/warehouses/${newWarehouse.id}`, { method: "DELETE", token })).status, 204);
  const newProductResponse = await call("/products", { method: "POST", token, body: { sku: "SYN-002", name: "Temporary item", category: "Synthetic Category", unit: "pcs", purchase_price: 1, sale_price: 2, min_stock: 0 } });
  assert.equal(newProductResponse.status, 201);
  const newProduct = await newProductResponse.json();
  assert.equal((await call(`/products/${newProduct.id}`, { method: "PATCH", token, body: { sale_price: 3 } })).status, 200);
  assert.equal((await call(`/products/${newProduct.id}`, { method: "DELETE", token })).status, 204);
  const newPartnerResponse = await call("/partners", { method: "POST", token, body: { type: "supplier", name: "Temporary supplier", inn: "", phone: "", email: "" } });
  assert.equal(newPartnerResponse.status, 201);
  const newPartner = await newPartnerResponse.json();
  assert.equal((await call(`/partners/${newPartner.id}`, { method: "PATCH", token, body: { type: "supplier", name: "Renamed supplier", inn: "", phone: "", email: "" } })).status, 200);
  assert.equal((await call(`/partners/${newPartner.id}`, { method: "DELETE", token })).status, 204);

  const purchaseResponse = await call("/purchases", { method: "POST", token, body: {
    supplierId: supplier.rows[0].id, warehouseId: warehouses.rows[0].id,
    items: [{ productId: product.rows[0].id, quantity: 5, price: 10 }]
  } });
  assert.equal(purchaseResponse.status, 201);
  const purchase = await purchaseResponse.json();
  assert.equal((await call(`/purchases/${purchase.id}/receive`, { method: "POST", token, body: {} })).status, 200);
  assert.equal((await call(`/purchases/${purchase.id}/receive`, { method: "POST", token, body: {} })).status, 409);

  const stockBeforeDraft = (await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity;
  const draftResponse = await call("/sales", { method: "POST", token, body: {
    status: "draft", clientId: client.rows[0].id, warehouseId: warehouses.rows[0].id,
    items: [{ productId: product.rows[0].id, quantity: 3, discount: 10 }]
  } });
  assert.equal(draftResponse.status, 201);
  const draft = await draftResponse.json();
  assert.equal(draft.status, "draft");
  assert.equal(draft.debt, 0);
  assert.equal((await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity, stockBeforeDraft,
    "PostgreSQL sale drafts must leave stock unchanged");
  assert.equal((await call(`/sales/${draft.id}/payments`, { method: "POST", token, body: { amount: 1, method: "cash" } })).status, 409);
  const completedDraft = await call(`/sales/${draft.id}/complete`, { method: "POST", token, body: {} });
  assert.equal(completedDraft.status, 200, await completedDraft.text());
  assert.equal((await call(`/sales/${draft.id}/complete`, { method: "POST", token, body: {} })).status, 409);
  assert.equal((await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity, stockBeforeDraft - 3,
    "PostgreSQL must deduct draft sale stock exactly once");
  assert.equal((await call(`/sales/${draft.id}/payments`, { method: "POST", token, body: { amount: draft.total, method: "card" } })).status, 201);

  const unavailableDraftResponse = await call("/sales", { method: "POST", token, body: {
    status: "draft", clientId: client.rows[0].id, warehouseId: warehouses.rows[0].id,
    items: [{ productId: unavailableProduct.rows[0].id, quantity: 1 }]
  } });
  assert.equal(unavailableDraftResponse.status, 201);
  const unavailableDraft = await unavailableDraftResponse.json();
  assert.equal((await call(`/sales/${unavailableDraft.id}/complete`, { method: "POST", token, body: {} })).status, 409,
    "PostgreSQL must reject conducting a draft with no stock");
  assert.equal((await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity, stockBeforeDraft - 3,
    "failed PostgreSQL draft conduct must not change unrelated stock");

  const saleResponse = await call("/sales", { method: "POST", token, body: {
    clientId: client.rows[0].id, warehouseId: warehouses.rows[0].id, initialPayment: 10,
    items: [{ productId: product.rows[0].id, quantity: 2, discount: 0 }]
  } });
  assert.equal(saleResponse.status, 201);
  const sale = await saleResponse.json();
  assert.equal(sale.debt, 20);
  assert.equal((await call(`/sales/${sale.id}/payments`, { method: "POST", token, body: { amount: 20, method: "transfer" } })).status, 201);
  assert.equal((await call(`/sales/${sale.id}/payments`, { method: "POST", token, body: { amount: 1, method: "transfer" } })).status, 409, "a paid sale cannot be overpaid");
  const payments = await (await call(`/sales/${sale.id}/payments`, { token })).json();
  assert.equal(payments.length, 2, "rejected overpayment must not create another payment");
  const stockAfterSale = (await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity;
  const failedTransfer = await call("/transfers", { method: "POST", token, body: {
    sourceWarehouseId: warehouses.rows[0].id, destinationWarehouseId: warehouses.rows[1].id,
    items: [{ productId: product.rows[0].id, quantity: 1 }, { productId: unavailableProduct.rows[0].id, quantity: 1 }]
  } });
  assert.equal(failedTransfer.status, 409);
  assert.equal((await db.query("SELECT quantity FROM stock WHERE product_id=$1 AND warehouse_id=$2", [product.rows[0].id, warehouses.rows[0].id])).rows[0].quantity, stockAfterSale, "failed transfer rolls back earlier stock decrements");
  assert.equal((await call("/transfers", { method: "POST", token, body: {
    sourceWarehouseId: warehouses.rows[0].id, destinationWarehouseId: warehouses.rows[1].id,
    items: [{ productId: product.rows[0].id, quantity: 2 }]
  } })).status, 201);
  assert.equal((await call("/inventory-counts", { method: "POST", token, body: {
    warehouseId: warehouses.rows[0].id, items: [{ productId: product.rows[0].id, countedQuantity: 10 }]
  } })).status, 201);
  for (const path of ["/purchases", "/sales", "/stock", "/movements", "/transfers", "/inventory-counts", "/finances", "/dashboard", "/reports"]) {
    assert.equal((await call(path, { token })).status, 200, path);
  }
  const dashboard = await (await call("/dashboard", { token })).json();
  assert.equal(dashboard.salesByDay.reduce((sum, row) => sum + row.value, 0), sale.total + draft.total, "dashboard chart includes only conducted PostgreSQL sales");
  const report = await (await call("/reports?from=2020-01-01&to=2030-12-31", { token })).json();
  assert.equal(report.summary.salesCount, 2, "reports include the conducted draft and immediate sale, but not unposted drafts");
  assert.equal(report.summary.revenue, sale.total + draft.total);
  assert.equal((await call("/not-a-route", { token })).status, 404);
  assert.equal(existsSync(sqlitePath), false, "PostgreSQL mode must not create or write a SQLite database");
  assert.ok(category.rows[0].id);
  assert.equal((await db.query("SELECT role FROM users WHERE email='admin@example.test'")).rows[0].role, "admin");
});
