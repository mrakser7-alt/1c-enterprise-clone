import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { openExample, register, signIn } from "../src/browser/accounts.ts";
import { changeLocal, readLocal } from "../src/browser/commands.ts";

// SQLite runs in the same WASM engine as Pages. jsdom only supplies the UI.
const session = await openExample();
const dom = new JSDOM("<!doctype html><html lang='ru'><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const name of [
  "window",
  "document",
  "HTMLElement",
  "Node",
  "MutationObserver",
  "FormData",
  "Event",
  "history",
  "location",
  "sessionStorage",
  "getComputedStyle",
  "navigator",
])
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
globalThis.React = React;
window.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 560, 245);
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const { render, cleanup, screen, within, waitFor } = await import("@testing-library/react");
const { default: userEvent } = await import("@testing-library/user-event");
const { WorkspaceView } = await import("../src/App.tsx");
const { Access } = await import("../src/components/Access.tsx");

afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
});
after(() => dom.window.close());

const user = userEvent.setup({ document: window.document });
const noop = () => {};
async function workspace(s = session) {
  render(React.createElement(WorkspaceView, { session: s, enter: noop, leave: noop }));
  const title = s.user.role === "storekeeper" ? "Склад" : "Обзор предприятия";
  await screen.findByRole("heading", { name: title, level: 1 });
}
const popup = () => within(screen.getByRole("dialog"));
const click = (name, root = screen) => user.click(root.getByRole("button", { name }));
const sub = (name) => click(name, popup());
const navigate = (name) => click(name, within(screen.getByRole("navigation")));
const field = async (name, value, root = popup()) => {
  const input = root.getByLabelText(name);
  await user.clear(input);
  await user.type(input, String(value));
};
const waitClosed = () => waitFor(() => assert.ok(!screen.queryByRole("dialog")), { timeout: 4000 });
const snapshot = (s = session) =>
  readLocal(s, (get) => ({
    report: get("/reports?from=2000-01-01&to=2099-12-31"),
    sales: get("/sales"),
    stock: get("/stock"),
  }));

test("Overview buttons and live graph follow a posted discounted sale, including a partial payment and settlement", async () => {
  await workspace();
  const before = await snapshot();
  await click("Сегодня");
  await waitFor(() => assert.ok(screen.getByText(/За один день видна/)));
  await click("Новая продажа");
  await field("Количество", 9999);
  assert.match(popup().getByRole("alert").textContent, /Недостаточно/);
  assert.equal(popup().getByRole("button", { name: "Провести продажу" }).disabled, true);
  await field("Количество", 2);
  await field("Скидка, %", 10);
  await field("Оплата сейчас, ₽", 3000);
  await sub("Добавить строку");
  assert.equal(popup().getAllByLabelText("Количество").length, 2);
  const added = popup().getAllByRole("button", { name: /^Убрать/ });
  await user.click(added[1]);
  await sub("Провести продажу");
  await waitClosed();
  const after = await snapshot();
  const sale = after.sales[0];
  assert.equal(sale.items.length, 1);
  assert.equal(sale.items[0].discount, 10);
  assert.equal(sale.items[0].quantity, 2);
  assert.equal(after.report.summary.sold - before.report.summary.sold, 2);
  assert.equal(after.report.summary.income - before.report.summary.income, 3000);
  const previous = before.stock.find(
    (r) => r.productId === sale.items[0].productId && r.warehouseId === sale.warehouseId,
  );
  assert.equal(
    after.stock.find((r) => r.productId === previous.productId && r.warehouseId === previous.warehouseId).quantity,
    previous.quantity - 2,
  );
  await click("Товары");
  await user.selectOptions(screen.getByRole("combobox", { name: "Товар на графике" }), sale.items[0].sku);
  assert.match(screen.getByRole("img").getAttribute("aria-label"), /Продано/);
  await user.selectOptions(screen.getByRole("combobox", { name: "Склад на графике" }), String(sale.warehouseId));
  await click("Остатки");
  assert.ok(
    screen
      .getByRole("img")
      .getAttribute("aria-label")
      .startsWith("На конец " + (previous.quantity - 2) + " "),
  );
  await click(sale.number);
  await popup().findByText("Перевод");
  await sub("Принять оплату");
  assert.equal(Number(popup().getByLabelText("Сумма оплаты, ₽").value), sale.debt);
  await sub("Принять оплату");
  await waitClosed();
  const paid = await snapshot();
  assert.equal(paid.sales[0].debt, 0);
  assert.equal(paid.report.summary.revenue, after.report.summary.revenue);
  assert.equal(paid.report.summary.debt, before.report.summary.debt);
  await click("Деньги");
  assert.match(screen.getByRole("img").getAttribute("aria-label"), /Поступления/);
  await click("Открыть отчёт");
  assert.ok(screen.getByRole("table", { name: "Обороты товаров за период" }));
});

test("Navigation, global search, notifications, company profile and warehouse tabs point to usable screens", async () => {
  await workspace();
  await click("Уведомления");
  const button = popup().getAllByRole("button", { name: /Низкий остаток|Нет на складе/ })[0];
  await user.click(button);
  await sub("Журнал движений");
  assert.ok(screen.getByRole("table", { name: "Журнал движений" }));
  for (const [tab, name] of [
    ["Остатки", "Остатки"],
    ["Инвентаризации", "Результаты сверки"],
    ["Перемещения", "Перемещения"],
  ]) {
    await click(tab);
    assert.ok(screen.getByRole("heading", { name: new RegExp("^" + name), level: 2 }));
  }
  for (const name of [
    "Продажи",
    "Закупки",
    "Финансы",
    "Номенклатура",
    "Контрагенты",
    "Сотрудники",
    "Отчёты",
    "Склад",
  ]) {
    await navigate(name);
    assert.ok(screen.getByRole("heading", { name, level: 1 }));
  }
  const input = screen.getByRole("searchbox", { name: "Поиск по предприятию" });
  await user.type(input, "HP-09{Enter}");
  assert.ok(popup().getByRole("heading", { name: "Гарнитура Studio" }));
  await sub("Продажа");
  assert.equal(popup().getByRole("combobox", { name: "Товар" }).selectedOptions[0].text.includes("HP-09"), true);
  await sub("Отмена");
  await click("Профиль");
  await sub("Как работать");
  assert.ok(popup().getByText(/Заполните справочники/));
  await sub("Закрыть");
});

test("Registration starts with an empty ledger. A full purchase, transfer and stock count can be entered from scratch", async () => {
  let owner;
  const setOwner = (s) => {
    owner = s;
  };
  const page = render(React.createElement(Access, { enter: setOwner, mode: "register" }));
  await field("Название предприятия", "Учебный магазин", screen);
  await field("Имя администратора", "Владелец", screen);
  await field("Электронная почта", "shop@example.invalid", screen);
  await field("Пароль, от 12 символов", crypto.randomUUID(), screen);
  await click("Создать и открыть");
  await waitFor(() => assert.ok(owner), { timeout: 4000 });
  page.unmount();
  await workspace(owner);
  assert.equal((await snapshot(owner)).sales.length, 0);
  const submit = async (name = "Сохранить") => {
    await sub(name);
    await waitClosed();
  };
  await click("Категория");
  await field("Название категории", "Техника");
  await submit();
  await click("Товар");
  await field("Наименование", "Модель А");
  await field("Артикул", "ART-A");
  await field("Закупочная цена, ₽", 10.05);
  await field("Цена продажи, ₽", 20);
  await submit();
  await navigate("Склад");
  for (const name of ["Корпус А", "Корпус Б"]) {
    await click("Добавить склад");
    await field("Название", name);
    await field("Адрес", "Первая площадка");
    await field("Ответственный", "Кладовщик");
    await submit();
  }
  await navigate("Контрагенты");
  for (const [type, name] of [
    ["client", "Заказчик"],
    ["supplier", "Фабрика"],
  ]) {
    await click("Добавить контрагента");
    await user.selectOptions(popup().getByRole("combobox", { name: "Тип" }), type);
    await field("Название", name);
    await submit();
  }
  await navigate("Закупки");
  await click("Новая закупка");
  await field("Количество", 12);
  await submit("Создать закупку");
  assert.equal((await snapshot(owner)).report.stockSummary.units, 0);
  await click(/^Изменить ПТ-/);
  assert.equal(popup().getByLabelText("Количество").value, "12");
  await field("Цена закупки за единицу, ₽", 9.99);
  await submit("Сохранить изменения");
  assert.equal((await readLocal(owner, (get) => get("/purchases")))[0].total, 119.88);
  await click("Провести поступление");
  await submit("Принять на склад");
  assert.equal((await snapshot(owner)).report.stockSummary.units, 12);
  await navigate("Склад");
  await click("Перемещение");
  await field("Количество", 4);
  await submit("Переместить");
  await click("Инвентаризация");
  assert.equal(popup().getByLabelText("Фактически пересчитано").value, "8");
  await field("Фактически пересчитано", 7);
  await submit("Провести сверку");
  assert.equal((await snapshot(owner)).report.stockSummary.units, 11);
  await click("Списание");
  await field("Причина списания", "Повреждение");
  await submit("Списать со склада");
  const deduction = await snapshot(owner);
  assert.equal(deduction.report.stockSummary.units, 10);
  assert.equal(deduction.report.summary.revenue, 0);
  assert.equal(
    deduction.report.turnover.reduce((n, r) => n + r.writtenOff, 0),
    1,
  );
  await navigate("Продажи");
  await click("Новая продажа");
  await user.selectOptions(popup().getByRole("combobox", { name: "Статус заказа" }), "draft");
  await field("Количество", 5);
  await submit("Сохранить черновик");
  assert.equal((await snapshot(owner)).report.summary.revenue, 0);
  await click(/^Изменить РН-/);
  assert.equal(popup().getByLabelText("Количество").value, "5");
  await field("Количество", 2);
  await submit("Сохранить изменения");
  assert.equal((await snapshot(owner)).sales[0].revision, 2);
  await click("Провести");
  await submit("Провести");
  const sold = await snapshot(owner);
  assert.equal(sold.report.stockSummary.units, 8);
  assert.equal(sold.report.summary.revenue, 40);
  await navigate("Финансы");
  await click("Новый расход");
  await field("Категория", "Доставка");
  await field("Сумма, ₽", 15);
  await field("Описание", "Отправка");
  await submit("Записать расход");
  assert.equal((await snapshot(owner)).report.summary.expenses, 15);
  await click(/Все долги клиентов/);
  assert.ok(screen.getByRole("heading", { level: 1, name: "Продажи" }));
});

test("The UI follows the actual role, including the default screen for a storekeeper", async () => {
  const owner = await register({
    name: "Владелец",
    company: "Компания",
    email: "owner@example.invalid",
    password: crypto.randomUUID(),
  });
  for (const role of ["storekeeper", "accountant", "manager", "director"]) {
    const email = role + "@example.invalid";
    const password = crypto.randomUUID();
    await changeLocal(owner, "POST", "/auth/users", { role, name: "Сотрудник", email, password });
    const employee = await signIn(owner.company.id, email, password);
    await workspace(employee);
    const menu = within(screen.getByRole("navigation"));
    const has = (name) => !!menu.queryByRole("button", { name });
    assert.equal(has("Сотрудники"), false);
    assert.equal(has("Склад"), role !== "accountant");
    assert.equal(has("Финансы"), role === "director" || role === "accountant");
    assert.equal(has("Продажи"), role !== "storekeeper");
    assert.equal(has("Закупки"), true);
    if (role === "storekeeper") assert.ok(screen.getByRole("button", { name: "Перемещение" }));
    if (role === "accountant") assert.ok(screen.getByRole("button", { name: "Новый расход" }));
    cleanup();
  }
});

test("An administrator creates, disables, reassigns and re-enables access from the staff screen", async () => {
  const owner = await register({
    name: "Владелец",
    email: "owner@example.invalid",
    company: "Отдел снабжения",
    password: crypto.randomUUID(),
  });
  const email = "staff@example.invalid",
    password = crypto.randomUUID();
  await workspace(owner);
  await navigate("Сотрудники");
  await click("Добавить сотрудника");
  await field("Имя", "Тестовый оператор");
  await field("Электронная почта", email);
  await field("Пароль, от 12 символов", password);
  await user.selectOptions(popup().getByRole("combobox", { name: "Роль" }), "storekeeper");
  await sub("Сохранить");
  await waitClosed();
  const first = await signIn(owner.company.id, email, password);
  assert.equal(first.user.role, "storekeeper");
  const row = () => within(screen.getByRole("row", { name: /Тестовый оператор/ }));
  await click("Изменить", row());
  await user.selectOptions(popup().getByRole("combobox", { name: "Роль" }), "accountant");
  await user.click(popup().getByRole("checkbox", { name: "Разрешить вход в систему" }));
  await sub("Сохранить");
  await waitClosed();
  assert.ok(row().getByText("Отключён"));
  await assert.rejects(
    readLocal(first, (get) => get("/products")),
    { status: 401 },
  );
  await assert.rejects(signIn(owner.company.id, email, password), { status: 401 });
  await click("Изменить", row());
  await user.click(popup().getByRole("checkbox", { name: "Разрешить вход в систему" }));
  await sub("Сохранить");
  await waitClosed();
  assert.equal((await signIn(owner.company.id, email, password)).user.role, "accountant");
  await assert.rejects(
    readLocal(first, (get) => get("/products")),
    { status: 401 },
  );
});

test("A payment record opens the printable document and the CSV action includes all pages after filtering", async (t) => {
  await workspace();
  const sale = (await snapshot()).sales.find((s) => s.paidAmount > 0);
  await navigate("Финансы");
  const links = screen.getAllByRole("button", { name: sale.number });
  await user.click(links[0]);
  const print = t.mock.method(window, "print", () => {});
  await sub("Печать");
  assert.equal(print.mock.callCount(), 1);
  assert.ok(popup().getByRole("heading", { name: "Оплаты" }));
  await sub("Закрыть");
  await navigate("Склад");
  await click("Журнал движений");
  let file;
  t.mock.method(URL, "createObjectURL", (blob) => {
    file = blob;
    return "blob:test-only";
  });
  const downloaded = t.mock.method(window.HTMLAnchorElement.prototype, "click", () => {});
  const journal = await readLocal(session, (get) => get("/movements?limit=200"));
  assert.ok(journal.total > 15);
  await click("Следующая страница");
  await click("Экспорт CSV");
  assert.equal(downloaded.mock.callCount(), 1);
  assert.equal((await file.text()).split("\r\n").length, journal.total + 1);
  await field("Документ или товар", journal.items[0].document, screen);
  await click("Экспорт CSV");
  assert.equal(
    (await file.text()).split("\r\n").length,
    journal.items.filter((row) => row.document === journal.items[0].document).length + 1,
  );
});
