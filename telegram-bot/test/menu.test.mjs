import { randomInt, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createBot, parseIds } from "../src/menu.ts";

// Tests inject both Telegram and ERP responses. No network or personal identifiers.
function fixture() {
  const local = randomInt(100, 99999);
  const apiCalls = [];
  const messages = [];
  let offline = false;
  const reader = async (path) => {
    apiCalls.push(path);
    if (offline) throw new Error("offline");
    if (path === "/products")
      return Array.from({ length: 11 }, (_, i) => ({
        name: "Образец " + (i + 1),
        sale_price: 100,
        stock: 7,
        unit: "уп.",
      }));
    if (path === "/sales")
      return [
        { status: "draft", number: "draft", total: 100, debt: 0, createdAt: "2026-03-04 10:00:00" },
        { status: "completed", number: "Posted #1", total: 105, debt: 1, completedAt: "2026-03-01T10:00:00.000Z" },
        { status: "completed", number: "Posted #2", total: 25, debt: 0, createdAt: "2026-03-02 10:00:00" },
      ];
    if (path.startsWith("/reports?"))
      return {
        period: { from: "2026-03-01", to: "2026-03-07" },
        summary: { revenue: 130, received: 129, debt: 1, income: 129, expenses: 20, salesCount: 2 },
        stockSummary: { units: 30, lowStockCount: 1 },
      };
    throw new Error("Unexpected API endpoint");
  };
  const bot = createBot(randomUUID(), parseIds(String(local)), reader);
  bot.botInfo = { id: local + 2, username: "test_only_bot", first_name: "Local", is_bot: true };
  bot.api.config.use(async (prev, method, payload) => {
    messages.push({ method, payload });
    return { ok: true, result: true };
  });
  const click = async (data, { id = local, type = "private" } = {}) => {
    const from = { id, first_name: "Local", is_bot: false };
    const message = { message_id: 1, chat: { id, type }, from, date: Date.now() / 1000 };
    await bot.handleUpdate({
      update_id: randomInt(1, 9999),
      callback_query: { data, id: randomUUID(), from, message, chat_instance: "test" },
    });
    return messages.at(-1).payload;
  };
  return {
    apiCalls,
    messages,
    click,
    local,
    fail: () => {
      offline = true;
    },
  };
}

test("Bot refuses absent or malformed allowlists, strangers, groups and stale callbacks", async () => {
  for (const list of ["", " ", undefined, "-1", "1,", "abc", "9999999999999999"])
    assert.throws(() => parseIds(list));
  const { click, local, apiCalls, messages } = fixture();
  assert.match((await click("recent", { id: local + 1 })).text, /закрыт/);
  assert.match((await click("catalog", { type: "group" })).text, /закрыт/);
  assert.match((await click("old_menu")).text, /start/);
  assert.ok(messages.every((m) => m.method === "answerCallbackQuery"));
  assert.deepEqual(apiCalls, []);
});

test("Every bot menu works against synthetic ERP data, including paging, report periods and both date formats", async () => {
  const { click, apiCalls, messages } = fixture();
  const home = await click("home");
  assert.deepEqual(
    home.reply_markup.inline_keyboard.flat().map((b) => b.callback_data),
    ["catalog", "reports", "recent"],
  );
  const page = await click("catalog");
  assert.match(page.text, /7 уп\./);
  assert.ok(!page.text.includes("Образец 11"));
  const next = await click(page.reply_markup.inline_keyboard.flat()[0].callback_data);
  assert.match(next.text, /Образец 11/);
  assert.equal(next.reply_markup.inline_keyboard.flat()[0].callback_data, "catalog:0");
  const recent = await click("recent");
  assert.match(recent.text, /Posted #1/);
  assert.match(recent.text, /Posted #2/);
  assert.doesNotMatch(recent.text, /Invalid Date|draft/);
  for (const key of ["reports", "reports:1", "reports:7", "reports:30"]) {
    const summary = await click(key);
    assert.match(summary.text, /Выручка · 130/);
    const query = new URLSearchParams(apiCalls.at(-1).split("?")[1]);
    if (key.includes(":"))
      assert.equal(
        (Date.parse(query.get("to")) - Date.parse(query.get("from"))) / 86400000 + 1,
        Number(key.slice(8)),
      );
  }
  assert.ok(
    messages
      .filter((m) => m.method === "sendMessage")
      .every((m) => m.payload.reply_markup.inline_keyboard.every((row) => row.length > 0)),
  );
});
