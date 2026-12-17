import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { register, signIn, signOut, openExample } from "../src/browser/accounts.ts";
import { access, listCompanies } from "../src/browser/storage.ts";
import { changeLocal, readLocal } from "../src/browser/commands.ts";
import { loadWorkspace, address } from "../src/lib/client.ts";
import { today, lastDays, salesCount, lineTotal, quantityAt, encodeCSV, money } from "../src/lib/ui.ts";
import { chartPoints, productPoints, stockPoints } from "../src/lib/analytics.ts";
import { dayKey, shiftDay } from "../../backend/src/ledger/model.ts";

const user = () => ({
  company: "Учебная база",
  name: "Администратор",
  email: "owner@example.invalid",
  password: crypto.randomUUID(),
});
function requests(session) {
  return {
    get: (path) => readLocal(session, (read) => read(path)),
    post: (path, body = {}) => changeLocal(session, "POST", path, body),
    patch: (path, body) => changeLocal(session, "PATCH", path, body),
    remove: (path) => changeLocal(session, "DELETE", path),
    load: (period = lastDays(7)) => loadWorkspace(session, period),
  };
}
async function company() {
  const account = user();
  const session = await register(account);
  const api = requests(session);
  const { post } = api;
  const category = await post("/categories", { name: "Техника" });
  const product = (sku, sale_price) =>
    post("/products", {
      sku,
      name: "Товар " + sku,
      category: category.name,
      sale_price,
      purchase_price: 1.55,
      min_stock: 2,
    });
  const warehouse = (name) => post("/warehouses", { name, address: "Зона хранения", responsible: "Кладовщик" });
  const a = await product("AAA", 10.01);
  const b = await product("BBB", 2.35);
  const origin = await warehouse("Первый");
  const target = await warehouse("Второй");
  const customer = await post("/partners", { type: "client", name: "Покупатель" });
  const supplier = await post("/partners", { type: "supplier", name: "Поставщик" });
  const purchase = {
    warehouseId: origin.id,
    supplierId: supplier.id,
    items: [
      { productId: a.id, quantity: 8, price: a.purchase_price },
      { productId: b.id, quantity: 4, price: b.purchase_price },
    ],
  };
  const sale = {
    warehouseId: origin.id,
    clientId: customer.id,
    items: [
      { productId: a.id, quantity: 3, discount: 50 },
      { productId: b.id, quantity: 2, discount: 10 },
    ],
  };
  function receive(id) {
    return post("/purchases/" + id + "/receive");
  }
  return { ...api, session, account, category, a, b, origin, target, customer, supplier, purchase, sale, receive };
}

test("A first visit creates linked example documents once and a sale changes the product graph", async () => {
  const session = await openExample();
  const { load, post } = requests(session);
  const before = await load();
  const p = before.products.find((p) => p.sku === "HP-09");
  const warehouseId = before.warehouses.find((w) => w.name === "Основной склад").id;
  const clientId = before.partners.find((p) => p.type === "client").id;
  assert.equal(before.sales.length, 15);
  assert.equal(before.purchases.length, 4);
  assert.equal(before.report.summary.salesCount, 7);
  const sale = await post("/sales", {
    warehouseId,
    clientId,
    items: [{ productId: p.id, quantity: 2, discount: 10 }],
    initialPayment: 3000,
  });
  assert.equal(sale.total, 8802);
  assert.equal(sale.debt, 5802);
  const after = await requests(await openExample()).load();
  assert.equal(after.sales.length, 16);
  assert.equal(after.report.summary.revenue - before.report.summary.revenue, sale.total);
  assert.equal(after.report.summary.income - before.report.summary.income, 3000);
  assert.equal(after.report.summary.debt - before.report.summary.debt, 5802);
  assert.equal(quantityAt(after, p.id, warehouseId), quantityAt(before, p.id, warehouseId) - 2);
  const graph = (data) => productPoints(data.report, data, p);
  assert.equal(graph(after).length, 7);
  assert.equal(graph(after).at(-1).sold - graph(before).at(-1).sold, 2);
  await post("/sales/" + sale.id + "/payments", { method: "card", amount: 5802 });
  const paid = await load();
  assert.equal(paid.report.summary.debt, before.report.summary.debt);
  assert.equal(paid.report.summary.revenue, after.report.summary.revenue);
  assert.equal(paid.report.summary.income, after.report.summary.income + 5802);
  assert.equal(paid.stock.length, after.stock.length);
  assert.deepEqual(paid.stock, after.stock);
  await assert.rejects(post("/auth/users", { ...user(), role: "accountant" }), { status: 403 });
  const owner = user();
  const protectedAccount = await register(owner, session);
  await assert.rejects(load(), { status: 401 });
  await assert.rejects(openExample(), { status: 401 });
  assert.equal((await requests(protectedAccount).load()).sales.length, 16);
});

test("An empty company supports a complete purchase, discounted sale, debt, payment and expense", async () => {
  const { load, post, get, remove, receive, sale, purchase, a, b, origin } = await company();
  const before = await load();
  assert.equal(before.report.summary.salesCount, 0);
  assert.deepEqual(before.finances, []);
  assert.equal(before.report.stockSummary.units, 0);
  const order = await post("/purchases", purchase);
  assert.equal(order.total, 18.6);
  assert.equal((await load()).report.summary.supplied, 0);
  await receive(order.id);
  await assert.rejects(receive(order.id), { status: 409 });
  await assert.rejects(remove("/purchases/" + order.id), { status: 409 });
  const goods = await load();
  assert.equal(goods.report.summary.supplied, 12);
  assert.equal(productPoints(goods.report, goods, b).at(-1).supplied, 4);
  const draft = await post("/sales", { ...sale, status: "draft" });
  assert.equal(draft.total, 19.25);
  assert.equal((await load()).report.summary.revenue, 0);
  await assert.rejects(post("/sales/" + draft.id + "/payments", { method: "card", amount: 5 }), { status: 409 });
  const posted = await post("/sales/" + draft.id + "/complete");
  assert.equal(posted.debt, 19.25);
  await assert.rejects(post("/sales/" + draft.id + "/complete"), { status: 409 });
  await assert.rejects(remove("/sales/" + draft.id), { status: 409 });
  await post("/sales/" + draft.id + "/payments", { method: "cash", amount: 5.11 });
  await assert.rejects(post("/sales/" + draft.id + "/payments", { method: "card", amount: 14.15 }), {
    status: 409,
  });
  await post("/finances", { category: "Транспорт", description: "Доставка", amount: 2.35 });
  const after = await load();
  assert.equal(after.sales[0].items.length, 2);
  assert.equal(after.sales[0].debt, 14.14);
  assert.equal(after.sales[0].paymentStatus, "partially_paid");
  assert.equal(after.report.summary.received, 5.11);
  assert.equal(after.report.summary.sold, 5);
  assert.equal(after.report.summary.expenses, 2.35);
  assert.equal(after.report.popularProducts[0].revenue, 15.02);
  assert.equal(after.report.popularProducts[1].revenue, 4.23);
  assert.equal(quantityAt(after, a.id, origin.id), 5);
  assert.equal(quantityAt(after, b.id, origin.id), 2);
  const graph = chartPoints(after.report);
  assert.equal(graph.at(-1).income, 5.11);
  assert.equal(graph.at(-1).revenue, 19.25);
  assert.equal(graph.at(-1).expenses, 2.35);
  const paid = await post("/sales/" + draft.id + "/payments", { amount: 14.14, method: "transfer" });
  assert.equal(paid.debt, 0);
  assert.equal((await get("/sales/" + draft.id + "/payments")).length, 2);
  assert.equal((await load()).report.summary.debt, 0);
  assert.equal((await get("/dashboard")).salesByDay.at(-1).value, 19.25);
});

test("Two concurrent tabs never sell or receive twice. A failed second line rolls back the full document", async () => {
  const { session, account, post, load, receive, purchase, sale, a, b } = await company();
  const other = requests(await signIn(session.company.id, account.email, account.password));
  const order = await post("/purchases", purchase);
  const both = (results) => {
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
  };
  both(await Promise.allSettled([receive(order.id), other.post("/purchases/" + order.id + "/receive")]));
  const before = await load();
  const impossible = [
    { productId: a.id, quantity: 2 },
    { productId: b.id, quantity: 20 },
  ];
  await assert.rejects(post("/sales", { ...sale, items: impossible, initialPayment: 5 }), { status: 409 });
  assert.deepEqual(await load(), before);
  await assert.rejects(post("/sales", { ...sale, items: [sale.items[0], sale.items[0]] }), { status: 400 });
  const last = { ...sale, items: [{ productId: a.id, quantity: 8 }] };
  both(await Promise.allSettled([post("/sales", last), other.post("/sales", last)]));
  const remaining = await other.load();
  assert.equal(remaining.sales.length, 1);
  assert.equal(remaining.report.summary.sold, 8);
  assert.equal(remaining.products.find((p) => p.id === a.id).stock, 0);
});

test("Transfers conserve goods, stale inventory never overwrites newer stock, turnover reconciles at both warehouses", async () => {
  const { load, post, receive, origin, target, purchase, a, b } = await company();
  await receive((await post("/purchases", purchase)).id);
  const transfers = {
    sourceWarehouseId: origin.id,
    destinationWarehouseId: target.id,
    items: [
      { productId: a.id, quantity: 3 },
      { productId: b.id, quantity: 2 },
    ],
  };
  await assert.rejects(post("/transfers", { ...transfers, destinationWarehouseId: origin.id }), { status: 400 });
  await assert.rejects(
    post("/transfers", { ...transfers, items: [transfers.items[0], { productId: b.id, quantity: 6 }] }),
    { status: 409 },
  );
  assert.equal((await load()).transfers.length, 0);
  await post("/transfers", transfers);
  const after = await load();
  assert.equal(after.report.stockSummary.units, 12);
  assert.equal(after.movements.filter((m) => m.type === "transfer").length, 4);
  assert.equal(stockPoints(after.report, after).at(-1).closing, 12);
  assert.equal(stockPoints(after.report, after, a, origin.id).at(-1).closing, 5);
  assert.equal(stockPoints(after.report, after, a, target.id).at(-1).closing, 3);
  assert.equal(productPoints(after.report, after, a, undefined, origin.id).at(-1).supplied, 8);
  assert.equal(productPoints(after.report, after, a, undefined, target.id).at(-1).supplied, 0);
  const inventory = {
    warehouseId: origin.id,
    items: [
      { productId: a.id, expectedQuantity: 5, countedQuantity: 4 },
      { productId: b.id, expectedQuantity: 2, countedQuantity: 3 },
    ],
  };
  await assert.rejects(
    post("/inventory-counts", {
      ...inventory,
      items: [inventory.items[0], { ...inventory.items[1], expectedQuantity: 3 }],
    }),
    { status: 409 },
  );
  assert.deepEqual((await load()).stock, after.stock);
  await post("/inventory-counts", inventory);
  const next = await load();
  assert.deepEqual(
    next.inventories[0].items.map((i) => i.difference),
    [-1, 1],
  );
  assert.equal(quantityAt(next, a.id, origin.id), 4);
  assert.equal(quantityAt(next, a.id, target.id), 3);
  assert.equal(stockPoints(next.report, next, a).at(-1).closing, 7);
  assert.equal(next.report.turnover.length, 4);
  for (const row of next.report.turnover) {
    assert.equal(row.opening, 0);
    assert.equal(row.closing, quantityAt(next, row.productId, row.warehouseId));
    assert.equal(
      row.closing,
      row.opening + row.incoming + row.transferIn - row.transferOut + row.correction - row.sold,
    );
  }
  const old = await load({ from: shiftDay(today(), -2), to: shiftDay(today(), -1) });
  assert.equal(old.report.stockSummary.units, 12);
  assert.ok(old.report.turnover.every((row) => row.closing === 0 && row.opening === 0));
  assert.ok(stockPoints(old.report, old).every((p) => p.closing === 0));
  const later = await load({ from: shiftDay(today(), 1), to: shiftDay(today(), 2) });
  assert.ok(later.report.turnover.every((row) => row.closing === row.opening));
  assert.ok(stockPoints(later.report, later).every((p) => p.opening === 12 && p.closing === 12));
});

test("Daily balances carry stock over quiet days, include losses and preserve the final balance over long periods", () => {
  const movement = (day, quantity) => ({ warehouseId: 2, productId: 3, createdAt: day + "T20:30:00Z", quantity });
  const data = {
    movements: [
      movement("2026-01-03", -4),
      movement("2026-01-03", -1),
      movement("2026-01-01", 2),
      movement("2026-01-05", 12),
    ],
  };
  const report = {
    period: { from: "2026-01-01", to: "2026-01-05" },
    turnover: [{ warehouseId: 2, productId: 3, opening: 5 }],
  };
  const rows = stockPoints(report, data, { id: 3 }, 2, 240);
  assert.deepEqual(
    rows.map((x) => x.closing),
    [5, 7, 7, 2, 2],
  );
  assert.ok(rows.every((x) => x.opening === 5));
  report.period.to = "2026-12-31";
  const long = stockPoints(report, data, undefined, undefined, 240);
  assert.ok(long.length <= 93);
  assert.equal(long.at(-1).closing, 14);
  assert.equal(long.at(-1).end, "2026-12-31");
});
test("Draft removal, archive safeguards and full directory editing preserve referenced records", async () => {
  const { get, post, patch, remove, category, customer, origin, a, b, sale, purchase } = await company();
  await assert.rejects(remove("/categories/" + category.id), { status: 409 });
  await patch("/categories/" + category.id, { name: "Другая категория" });
  assert.ok((await get("/products")).every((p) => p.category === "Другая категория"));
  await patch("/products/" + a.id, { sale_price: 0.99 });
  await assert.rejects(patch("/products/" + a.id, { sale_price: 0.001 }), { status: 400 });
  await assert.rejects(patch("/products/" + a.id, { sale_price: -2 }), { status: 400 });
  await assert.rejects(patch("/products/" + a.id, { sku: b.sku }), { status: 409 });
  assert.equal((await get("/products")).find((p) => p.id === a.id).sale_price, 0.99);
  await patch("/warehouses/" + origin.id, { name: "Новый склад", address: "Зона №2", responsible: "Менеджер" });
  await patch("/partners/" + customer.id, { name: "Новый клиент", type: "client", inn: "0000000000" });
  await assert.rejects(patch("/partners/" + customer.id, { name: "Новый клиент", type: "client", inn: "-" }), {
    status: 400,
  });
  const order = await post("/purchases", purchase);
  await assert.rejects(remove("/products/" + a.id), { status: 409 });
  await remove("/purchases/" + order.id);
  const draft = await post("/sales", { ...sale, status: "draft" });
  assert.equal((await get("/sales"))[0].client, "Новый клиент");
  await assert.rejects(remove("/partners/" + customer.id), { status: 409 });
  await assert.rejects(patch("/partners/" + customer.id, { name: "Изменённый", type: "supplier" }), {
    status: 409,
  });
  await assert.rejects(remove("/warehouses/" + origin.id), { status: 409 });
  await assert.rejects(remove("/products/" + a.id), { status: 409 });
  await remove("/sales/" + draft.id);
  await remove("/products/" + a.id);
  await remove("/products/" + b.id);
  await remove("/categories/" + category.id);
  await remove("/warehouses/" + origin.id);
  await remove("/partners/" + customer.id);
  for (const path of ["/products", "/categories", "/sales", "/purchases"]) assert.deepEqual(await get(path), []);
  assert.equal((await get("/warehouses")).length, 1);
  assert.equal((await get("/partners")).length, 1);
  assert.equal((await get("/products/archive")).length, 2);
  await post("/products/" + a.id + "/restore");
  assert.equal((await get("/products/archive")).length, 1);
  assert.equal((await get("/products"))[0].sku, a.sku);
  assert.equal((await get("/categories"))[0].name, "Другая категория");
});

test("Login, isolated companies, role restrictions, disabling access, session expiry and logout", async () => {
  const { session, account, post, patch, get } = await company();
  const second = await register(account);
  assert.notEqual(second.company.id, session.company.id);
  assert.deepEqual(await requests(second).get("/products"), []);
  await assert.rejects(requests({ ...session, company: second.company }).get("/products"), { status: 401 });
  assert.ok((await listCompanies()).every((c) => !c.token && !c.password && !c.email));
  const person = {
    name: "Менеджер",
    email: "manager@example.invalid",
    password: crypto.randomUUID(),
    role: "manager",
  };
  const employee = await post("/auth/users", person);
  assert.ok(!("password" in employee));
  assert.ok(!JSON.stringify(await get("/auth/users")).includes("password"));
  await assert.rejects(signIn(session.company.id, person.email, crypto.randomUUID()), { status: 401 });
  const manager = await signIn(session.company.id, person.email.toUpperCase(), person.password);
  const menu = await requests(manager).load();
  assert.ok(menu.report);
  assert.deepEqual(menu.finances, []);
  await assert.rejects(requests(manager).get("/finances"), { status: 403 });
  await assert.rejects(requests({ ...manager, user: session.user }).post("/auth/users", person), { status: 403 });
  await assert.rejects(patch("/auth/users/" + session.user.id, { active: false, role: "admin" }), { status: 409 });
  await patch("/auth/users/" + employee.id, { active: false, role: "manager" });
  await assert.rejects(requests(manager).load(), { status: 401 });
  await assert.rejects(signIn(session.company.id, person.email, person.password), { status: 401 });
  await patch("/auth/users/" + employee.id, { active: true, role: "manager" });
  await assert.rejects(requests(manager).load(), { status: 401 });
  await access(session.company.id, true, (db) => db.exec("UPDATE browser_sessions SET expires=0"));
  await assert.rejects(get("/categories"), { status: 401 });
  await signOut(second);
  await assert.rejects(requests(second).load(), { status: 401 });
});

test("Period boundaries use posting time, respect the local day, and keep late payments separate", async () => {
  const { session, post, get, receive, purchase, sale } = await company();
  const order = await post("/purchases", purchase);
  await receive(order.id);
  const doc = await post("/sales", { ...sale, status: "draft" });
  await post("/sales/" + doc.id + "/complete");
  await post("/sales/" + doc.id + "/payments", { amount: 1.75, method: "transfer" });
  await access(session.company.id, true, (db) =>
    db.exec(`
    UPDATE sales SET created_at='2025-12-28 11:00:00',completed_at='2025-12-31 22:30:00';
    UPDATE movements SET created_at='2025-12-31 22:30:00' WHERE type='sale';
    UPDATE purchases SET received_at='2025-12-30 04:00:00';
    UPDATE movements SET created_at='2025-12-30 04:00:00' WHERE type='receipt';
    UPDATE finance_operations SET created_at='2026-01-02 01:00:00';
  `),
  );
  const report = (day, offset = 240) => get("/reports?from=" + day + "&to=" + day + "&offsetMinutes=" + offset);
  assert.equal((await report("2025-12-28")).summary.salesCount, 0);
  assert.equal((await report("2025-12-31")).summary.salesCount, 0);
  assert.equal((await report("2025-12-31", 0)).summary.salesCount, 1);
  const jan = await report("2026-01-01");
  assert.equal(jan.summary.salesCount, 1);
  assert.equal(jan.summary.income, 0);
  assert.equal(jan.summary.received, 1.75);
  assert.equal(jan.summary.sold, 5);
  const paymentDay = await report("2026-01-02");
  assert.equal(paymentDay.summary.income, 1.75);
  assert.equal(paymentDay.summary.revenue, 0);
  assert.equal(chartPoints(paymentDay).length, 1);
  const annual = await get("/reports?from=2025-01-01&to=2026-12-31");
  const points = chartPoints(annual);
  assert.ok(points.length <= 93);
  assert.equal(
    points.reduce((sum, d) => sum + d.sold, 0),
    5,
  );
});

test("CSV preserves Russian amounts, negative quantities and multiline labels without executing text as formulas", () => {
  assert.equal(
    encodeCSV([
      ["Наименование", "Цена", "Разница"],
      ['Коробка; "А"\nмалая', 1.25, -2],
    ]),
    '\ufeff"Наименование";"Цена";"Разница"\r\n"Коробка; ""А""\nмалая";"1,25";"-2"',
  );
  for (const value of ["=1+1", " +1", "-2", "@ABC", "\t123", "\n1"])
    assert.equal(encodeCSV([[value]]), "\ufeff\"'" + value + '"');
});

test("Input limits and service addresses have explicit validation", () => {
  assert.equal(address("https://book.example.test/"), "https://book.example.test/api");
  assert.equal(address("http://127.0.0.1:4000/api/"), "http://127.0.0.1:4000/api");
  for (const url of [
    "https://a:b@example.test",
    "http://book.example.test",
    "https://example.test?data=x",
    "file:///tmp/x",
  ])
    assert.throws(() => address(url));
  assert.equal(lineTotal(8.15, 1, 50), 4.08);
  assert.equal(money(150.5), "150,50 ₽");
  assert.equal(money(150), "150 ₽");
  assert.equal(lineTotal(10.01, 3, 50), 15.02);
  assert.equal(lineTotal(1e308, 1), 0);
  assert.equal(dayKey(new Date("2025-12-31T23:59:59Z"), 240), "2026-01-01");
  assert.deepEqual([1, 2, 5, 11, 21].map(salesCount), [
    "1 продажа",
    "2 продажи",
    "5 продаж",
    "11 продаж",
    "21 продажа",
  ]);
});

test("Encrypted local backup round-trips the ledger without transferring staff, sessions or overwriting another book", async () => {
  const { createBackup, restoreBackup } = await import("../src/browser/backup.ts");
  const { session, post, purchase, receive, sale, load } = await company();
  await receive((await post("/purchases", purchase)).id);
  await post("/sales", { ...sale, initialPayment: 5 });
  const operator = {
    name: "Оператор",
    email: "staff@example.invalid",
    password: crypto.randomUUID(),
    role: "accountant",
  };
  await post("/auth/users", operator);
  const employee = await signIn(session.company.id, operator.email, operator.password);
  const key = crypto.randomUUID();
  await assert.rejects(createBackup(employee, key), { status: 403 });
  const copy = await createBackup(session, key);
  const file = new Blob([copy]);
  const raw = new TextDecoder().decode(copy);
  for (const value of ["Покупатель", "sale_price", session.token, operator.email]) assert.ok(!raw.includes(value));
  const owner = { ...user(), name: "Владелец копии", email: "new-owner@example.invalid" };
  const before = await listCompanies();
  await assert.rejects(restoreBackup(file, crypto.randomUUID(), owner), /пароль/);
  const corrupt = copy.slice();
  corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(restoreBackup(new Blob([corrupt]), key, owner), /повреждён/);
  assert.deepEqual(await listCompanies(), before);
  const restored = await restoreBackup(file, key, owner);
  assert.notEqual(restored.company.id, session.company.id);
  const a = await load();
  const b = await requests(restored).load();
  assert.equal(b.employees.length, 1);
  assert.equal(b.employees[0].email, owner.email);
  assert.deepEqual({ ...a, employees: [] }, { ...b, employees: [] });
  await requests(restored).post("/categories", { name: "Только в копии" });
  assert.deepEqual(await load(), a);
  await assert.rejects(requests({ ...session, company: restored.company }).get("/products"), { status: 401 });
});
