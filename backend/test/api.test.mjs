import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

test("ERP API authentication, stock documents, payments, roles and error responses", { timeout: 30_000 }, async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "enterprise-api-test-"));
  const databasePath = join(dataDir, "test.sqlite");
  const portServer = createServer();
  await new Promise((resolve, reject) => portServer.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const port = portServer.address().port;
  await new Promise((resolve, reject) => portServer.close((error) => error ? reject(error) : resolve()));

  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      DATABASE_PATH: databasePath,
      PORT: String(port),
      JWT_SECRET: "automated-test-secret-that-is-long-enough",
      ADMIN_EMAIL: "admin@example.invalid",
      ADMIN_PASSWORD: "test-admin-password"
    },
    stdio: "ignore"
  });
  const base = `http://127.0.0.1:${port}/api`;
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    rmSync(dataDir, { recursive: true, force: true });
  });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`API process exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) { ready = true; break; }
    } catch { /* API is still starting. */ }
    await delay(100);
  }
  assert.equal(ready, true, "API should start with an isolated temporary database");

  const call = (path, { method = "GET", token, body, rawBody, headers = {} } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined || rawBody !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : rawBody
  });
  const json = async (response) => response.json();
  const login = async (email, password) => {
    const response = await call("/auth/login", { method: "POST", body: { email, password } });
    return { response, data: await json(response) };
  };

  const invalidLogin = await call("/auth/login", { method: "POST", body: { email: "nope", password: "x" } });
  assert.equal(invalidLogin.status, 400);
  assert.equal((await call("/products")).status, 401);

  const adminLogin = await login("admin@example.invalid", "test-admin-password");
  assert.equal(adminLogin.response.status, 200);
  assert.equal((await login("ADMIN@EXAMPLE.INVALID", "test-admin-password")).response.status, 200,
    "SQLite login must treat email casing consistently");
  const adminToken = adminLogin.data.token;
  const usersResponse = await call("/auth/users", { token: adminToken });
  assert.equal(usersResponse.status, 200);
  const listedUsers = await usersResponse.json();
  assert.equal(listedUsers[0].email, "admin@example.invalid");
  assert.equal(typeof listedUsers[0].active, "boolean", "user state must use the same boolean type in both databases");
  assert.equal("passwordHash" in listedUsers[0], false, "user listing must never expose password hashes");
  assert.equal((await call("/unknown-route", { token: adminToken })).status, 404);
  assert.equal((await call("/categories", { method: "POST", token: adminToken, rawBody: "{" })).status, 400);
  assert.equal((await call("/categories", { method: "POST", token: adminToken, rawBody: "x".repeat(1_100_000) })).status, 413);
  const categories = await json(await call("/categories", { token: adminToken }));
  const usedCategory = categories.find((category) => category.name === "Электроника");
  assert.ok(usedCategory, "seed products have a category");
  assert.equal((await call(`/categories/${usedCategory.id}`, { method: "PATCH", token: adminToken, body: { name: "Электроника тест" } })).status, 200);
  const renamedProducts = await json(await call("/products", { token: adminToken }));
  assert.ok(renamedProducts.filter((product) => product.sku === "NB-001" || product.sku === "MN-024").every((product) => product.category === "Электроника тест"),
    "renaming a category must update its product cards");
  assert.equal((await call(`/categories/${usedCategory.id}`, { method: "PATCH", token: adminToken, body: { name: "Электроника" } })).status, 200);
  assert.equal((await call(`/categories/${usedCategory.id}`, { method: "DELETE", token: adminToken })).status, 409,
    "a category in use must not be deleted");
  const createdCategoryResponse = await call("/categories", { method: "POST", token: adminToken, body: { name: "Временная категория" } });
  const createdCategory = await json(createdCategoryResponse);
  assert.equal(createdCategoryResponse.status, 201);
  assert.equal((await call(`/categories/${createdCategory.id}`, { method: "PATCH", token: adminToken, body: { name: "Изменённая категория" } })).status, 200);
  assert.equal((await call(`/categories/${createdCategory.id}`, { method: "DELETE", token: adminToken })).status, 204);

  const before = await json(await call("/stock", { token: adminToken }));
  const sourceBefore = before.find((row) => row.productId === 1 && row.warehouseId === 1).quantity;
  const destinationBefore = before.find((row) => row.productId === 1 && row.warehouseId === 2).quantity;

  const purchaseResponse = await call("/purchases", {
    method: "POST", token: adminToken,
    body: { supplierId: 3, warehouseId: 1, items: [{ productId: 1, quantity: 3, price: 100 }] }
  });
  const purchase = await json(purchaseResponse);
  assert.equal(purchaseResponse.status, 201);
  const draftStock = await json(await call("/stock", { token: adminToken }));
  assert.equal(draftStock.find((row) => row.productId === 1 && row.warehouseId === 1).quantity, sourceBefore);
  const received = await call(`/purchases/${purchase.id}/receive`, { method: "POST", token: adminToken, body: {} });
  assert.equal(received.status, 200);
  assert.equal((await call(`/purchases/${purchase.id}/receive`, { method: "POST", token: adminToken, body: {} })).status, 409);
  let stock = await json(await call("/stock", { token: adminToken }));
  assert.equal(stock.find((row) => row.productId === 1 && row.warehouseId === 1).quantity, sourceBefore + 3);

  const transferResponse = await call("/transfers", {
    method: "POST", token: adminToken,
    body: { sourceWarehouseId: 1, destinationWarehouseId: 2, items: [{ productId: 1, quantity: 2 }] }
  });
  assert.equal(transferResponse.status, 201);
  stock = await json(await call("/stock", { token: adminToken }));
  const sourceAfterTransfer = stock.find((row) => row.productId === 1 && row.warehouseId === 1).quantity;
  const destinationAfterTransfer = stock.find((row) => row.productId === 1 && row.warehouseId === 2).quantity;
  assert.equal(sourceAfterTransfer, sourceBefore + 1);
  assert.equal(destinationAfterTransfer, destinationBefore + 2);
  const transferCountBeforeFailure = (await json(await call("/transfers", { token: adminToken }))).length;
  assert.equal((await call("/transfers", {
    method: "POST", token: adminToken,
    body: { sourceWarehouseId: 1, destinationWarehouseId: 2, items: [{ productId: 1, quantity: 1_000_000 }] }
  })).status, 409);
  assert.equal((await json(await call("/transfers", { token: adminToken }))).length, transferCountBeforeFailure, "failed transfer must roll back its document");
  stock = await json(await call("/stock", { token: adminToken }));
  assert.equal(stock.find((row) => row.productId === 1 && row.warehouseId === 1).quantity, sourceAfterTransfer);
  assert.equal(stock.find((row) => row.productId === 1 && row.warehouseId === 2).quantity, destinationAfterTransfer);

  const countedQuantity = destinationBefore + 1;
  const inventoryResponse = await call("/inventory-counts", {
    method: "POST", token: adminToken,
    body: { warehouseId: 2, items: [{ productId: 1, countedQuantity }] }
  });
  const inventory = await json(inventoryResponse);
  assert.equal(inventoryResponse.status, 201);
  assert.equal(inventory.items[0].difference, -1);
  stock = await json(await call("/stock", { token: adminToken }));
  assert.equal(stock.find((row) => row.productId === 1 && row.warehouseId === 2).quantity, countedQuantity);
  const inventoryMovements = await json(await call("/movements?type=inventory&productId=1", { token: adminToken }));
  assert.equal(inventoryMovements.items[0].quantity, -1);

  const invalidSale = await call("/sales", { method: "POST", token: adminToken, body: { items: [] } });
  assert.equal(invalidSale.status, 400);
  const insufficientSale = await call("/sales", {
    method: "POST", token: adminToken,
    body: { clientId: 1, warehouseId: 1, items: [{ productId: 2, quantity: 1_000_000 }] }
  });
  assert.equal(insufficientSale.status, 409);

  const beforeDraft = await json(await call("/stock", { token: adminToken }));
  const productTwoBeforeDraft = beforeDraft.find((row) => row.productId === 2 && row.warehouseId === 1).quantity;
  const draftResponse = await call("/sales", { method: "POST", token: adminToken, body: {
    status: "draft", clientId: 1, warehouseId: 1,
    items: [{ productId: 2, quantity: 1, discount: 0 }]
  } });
  const draft = await json(draftResponse);
  assert.equal(draftResponse.status, 201);
  assert.equal(draft.status, "draft");
  assert.equal(draft.total, 17_990);
  assert.equal(draft.debt, 0, "draft sale amounts are not outstanding receivables before conducting");
  stock = await json(await call("/stock", { token: adminToken }));
  assert.equal(stock.find((row) => row.productId === 2 && row.warehouseId === 1).quantity, productTwoBeforeDraft,
    "saving a sale draft must not change stock");
  const reportWithDraft = await json(await call("/reports?from=2020-01-01&to=2030-12-31", { token: adminToken }));
  assert.equal(reportWithDraft.summary.salesCount, 0, "sales reports must ignore unposted drafts");
  assert.equal((await call(`/sales/${draft.id}/payments`, { method: "POST", token: adminToken,
    body: { amount: 1, method: "cash" } })).status, 409, "draft sales cannot receive payments");
  const completedDraft = await call(`/sales/${draft.id}/complete`, { method: "POST", token: adminToken, body: {} });
  assert.equal((await json(completedDraft)).status, "completed");
  assert.equal((await call(`/sales/${draft.id}/complete`, { method: "POST", token: adminToken, body: {} })).status, 409,
    "a completed sale cannot be conducted twice");
  stock = await json(await call("/stock", { token: adminToken }));
  assert.equal(stock.find((row) => row.productId === 2 && row.warehouseId === 1).quantity, productTwoBeforeDraft - 1,
    "conducting a sale draft must deduct stock once");
  const draftPayment = await call(`/sales/${draft.id}/payments`, { method: "POST", token: adminToken,
    body: { amount: draft.total, method: "card" } });
  assert.equal(draftPayment.status, 201);

  const unavailableDraftResponse = await call("/sales", { method: "POST", token: adminToken, body: {
    status: "draft", clientId: 1, warehouseId: 1,
    items: [{ productId: 1, quantity: 1_000_000, discount: 0 }]
  } });
  const unavailableDraft = await json(unavailableDraftResponse);
  assert.equal(unavailableDraftResponse.status, 201, "a draft can be saved before stock availability is checked");
  assert.equal((await call(`/sales/${unavailableDraft.id}/complete`, { method: "POST", token: adminToken, body: {} })).status, 409,
    "conducting a draft must reject insufficient stock");
  const afterFailedConduct = await json(await call("/stock", { token: adminToken }));
  assert.equal(afterFailedConduct.find((row) => row.productId === 1 && row.warehouseId === 1).quantity, sourceBefore + 1,
    "a failed draft conduct must leave stock unchanged");

  const saleResponse = await call("/sales", {
    method: "POST", token: adminToken,
    body: { clientId: 1, warehouseId: 1, initialPayment: 100, paymentMethod: "cash", items: [{ productId: 2, quantity: 2, discount: 10 }] }
  });
  const sale = await json(saleResponse);
  assert.equal(saleResponse.status, 201);
  assert.equal(sale.total, 32_382);
  assert.equal(sale.debt, 32_282);
  const overpayment = await call(`/sales/${sale.id}/payments`, {
    method: "POST", token: adminToken, body: { amount: sale.debt + 1, method: "cash" }
  });
  assert.equal(overpayment.status, 409);
  const payment = await call(`/sales/${sale.id}/payments`, {
    method: "POST", token: adminToken, body: { amount: sale.debt, method: "transfer" }
  });
  assert.equal(payment.status, 201);
  const payments = await json(await call(`/sales/${sale.id}/payments`, { token: adminToken }));
  assert.equal(payments.length, 2);

  assert.equal((await call("/reports?from=2025-02-31&to=2025-03-01", { token: adminToken })).status, 400,
    "report filters must reject impossible calendar dates");
  assert.equal((await call("/reports?from=2025-03-02&to=2025-03-01", { token: adminToken })).status, 400,
    "report filters must reject reversed date ranges");
  const reports = await json(await call("/reports?from=2020-01-01&to=2030-12-31", { token: adminToken }));
  assert.equal(reports.summary.salesCount, 2);
  assert.equal(reports.summary.revenue, sale.total + draft.total);
  assert.equal(reports.summary.received, sale.total + draft.total);
  assert.equal(reports.summary.debt, 0);
  assert.ok(Array.isArray(reports.stockByWarehouse), "reports include current stock totals by warehouse");
  const today = new Date().toISOString().slice(0, 10);
  const todayReports = await json(await call(`/reports?from=${today}&to=${today}`, { token: adminToken }));
  assert.equal(todayReports.summary.salesCount, 2, "custom one-day report includes both sales conducted today");

  const accountantCreated = await call("/auth/users", {
    method: "POST", token: adminToken,
    body: { email: "read-only@example.invalid", name: "Read Only", password: "read-only-test-password", role: "accountant" }
  });
  assert.equal(accountantCreated.status, 201);
  const accountantLogin = await login("read-only@example.invalid", "read-only-test-password");
  assert.equal(accountantLogin.response.status, 200);
  assert.equal((await call("/auth/users", { token: accountantLogin.data.token })).status, 403,
    "only administrators may list user accounts");
  assert.equal((await call("/products", { token: accountantLogin.data.token })).status, 200);
  assert.equal((await call("/warehouses", { token: accountantLogin.data.token })).status, 200,
    "accountants need the warehouse directory to create purchases");
  assert.equal((await call("/sales", { method: "POST", token: accountantLogin.data.token, body: {} })).status, 403);
  assert.equal((await call(`/sales/${unavailableDraft.id}/complete`, { method: "POST", token: accountantLogin.data.token, body: {} })).status, 403,
    "accountants cannot conduct sales");
  assert.equal((await call("/purchases", { method: "POST", token: accountantLogin.data.token,
    body: { supplierId: 3, warehouseId: 1, items: [{ productId: 1, quantity: 1, price: 100 }] } })).status, 201);
  const expenseResponse = await call("/finances", { method: "POST", token: accountantLogin.data.token,
    body: { category: "Логистика", amount: 1250, description: "Тестовый расход" } });
  assert.equal(expenseResponse.status, 201);
  assert.equal((await json(expenseResponse)).type, "expense");
  assert.equal((await call("/finances", { method: "POST", token: accountantLogin.data.token,
    body: { type: "income", category: "Продажи", amount: 100, description: "Доход вручную" } })).status, 400);

  const roleTokens = {};
  for (const role of ["director", "manager", "storekeeper"]) {
    const email = `${role}@example.invalid`;
    const created = await call("/auth/users", { method: "POST", token: adminToken,
      body: { email, name: `Test ${role}`, password: "role-test-password", role } });
    assert.equal(created.status, 201, `admin can assign the ${role} role`);
    const signedIn = await login(email, "role-test-password");
    assert.equal(signedIn.response.status, 200);
    roleTokens[role] = signedIn.data.token;
  }
  assert.equal((await call("/finances", { token: roleTokens.director })).status, 200);
  assert.equal((await call("/auth/users", { token: roleTokens.director })).status, 403,
    "directors cannot manage employee accounts");
  assert.equal((await call("/sales", { token: roleTokens.manager })).status, 200);
  assert.equal((await call("/finances", { token: roleTokens.manager })).status, 403);
  assert.equal((await call("/transfers", { method: "POST", token: roleTokens.manager, body: {} })).status, 403,
    "managers can view transfers but cannot post stock transfers");
  assert.equal((await call("/stock", { token: roleTokens.storekeeper })).status, 200);
  assert.equal((await call("/purchases", { token: roleTokens.storekeeper })).status, 200);
  assert.equal((await call("/sales", { token: roleTokens.storekeeper })).status, 403);
  assert.equal((await call("/dashboard", { token: roleTokens.storekeeper })).status, 403);

  const movements = await json(await call("/movements?limit=200", { token: adminToken }));
  assert.ok(movements.items.some((row) => row.type === "receipt" && row.quantity === 3));
  assert.ok(movements.items.some((row) => row.type === "transfer" && row.quantity === -2));
  assert.ok(movements.items.some((row) => row.type === "sale" && row.quantity === -2));
  assert.ok(movements.items.some((row) => row.type === "sale" && row.quantity === -1));
});
