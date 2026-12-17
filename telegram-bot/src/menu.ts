import { Bot, InlineKeyboard, type Context } from "grammy";

type Reader = <T>(path: string) => Promise<T>;
type Product = { name: string; sale_price: number; stock: number; unit: string };
type Sale = {
  number: string;
  total: number;
  debt: number;
  status: string;
  completedAt: string | null;
  createdAt: string;
};
type Report = {
  period: { from: string; to: string };
  summary: {
    revenue: number;
    received: number;
    income: number;
    expenses: number;
    debt: number;
    salesCount: number;
  };
  stockSummary: { units: number; lowStockCount: number };
};
const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const fractional = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => (Number.isInteger(n) ? format : fractional).format(n) + " ₽";
const asDate = (value: string) => new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
const isoDay = (now: Date) => new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function parseIds(value: string | undefined) {
  const ids = new Set<number>();
  for (const raw of (value ?? "").split(",")) {
    const id = raw.trim();
    if (!/^\d{1,16}$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0)
      throw new Error("Provide an explicit list of valid Telegram users in ALLOWED_USER_IDS");
    ids.add(Number(id));
  }
  return ids;
}

const home = () =>
  new InlineKeyboard()
    .text("📦 Каталог", "catalog")
    .text("📊 Отчёты", "reports")
    .row()
    .text("🧾 Последние продажи", "recent");
const back = (keyboard = new InlineKeyboard()) =>
  (keyboard.inline_keyboard.some((row) => row.length) ? keyboard.row() : keyboard).text("Главное меню", "home");

export function createBot(token: string, allowed: ReadonlySet<number>, read: Reader) {
  const bot = new Bot(token);
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || !ctx.from || !allowed.has(ctx.from.id)) {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Доступ закрыт" });
      else if (ctx.chat?.type === "private") await ctx.reply("Доступ закрыт. Обратитесь к владельцу системы.");
      return;
    }
    await next();
  });

  async function page(ctx: Context, key: string) {
    const send = (text: string, buttons: InlineKeyboard) => ctx.reply(text, { reply_markup: buttons });
    if (key === "home")
      return send(
        "Пульс · учёт предприятия\n\nСводка с сервера предприятия. Выберите раздел для просмотра.",
        home(),
      );
    if (key.startsWith("catalog")) {
      const products = await read<Product[]>("/products");
      const limit = 10;
      const pages = Math.max(1, Math.ceil(products.length / limit));
      const index = Math.min(Number(key.split(":")[1] ?? 0), pages - 1);
      const rows = products
        .slice(index * limit, index * limit + limit)
        .map((p) => "• " + p.name + "\n  " + money(p.sale_price) + " · " + p.stock + " " + p.unit);
      const nav = new InlineKeyboard();
      if (index > 0) nav.text("← Назад", "catalog:" + (index - 1));
      if (index < pages - 1) nav.text("Дальше →", "catalog:" + (index + 1));
      return send(
        "📦 Каталог · " + (index + 1) + " из " + pages + "\n\n" + (rows.join("\n\n") || "Каталог пока пуст."),
        back(nav),
      );
    }
    if (key === "recent") {
      const sales = await read<Sale[]>("/sales");
      const rows = sales
        .filter((s) => s.status === "completed")
        .slice(0, 5)
        .map(
          (s) =>
            "• " +
            s.number +
            " · " +
            asDate(s.completedAt ?? s.createdAt).toLocaleDateString("ru-RU") +
            "\n  " +
            money(s.total) +
            " · долг " +
            money(s.debt),
        );
      return send("🧾 Последние продажи\n\n" + (rows.join("\n\n") || "Проведённых продаж пока нет."), back());
    }
    const now = new Date();
    const length = Number(key.split(":")[1]);
    const start = new Date(now);
    if (length) start.setDate(now.getDate() + 1 - length);
    else start.setDate(1);
    const filter = new URLSearchParams({
      from: isoDay(start),
      to: isoDay(now),
      offsetMinutes: String(-now.getTimezoneOffset()),
    });
    const { period, summary, stockSummary } = await read<Report>("/reports?" + filter);
    const periods = new InlineKeyboard()
      .text("Сегодня", "reports:1")
      .text("7 дней", "reports:7")
      .text("30 дней", "reports:30");
    return send(
      [
        "📊 " + period.from + " — " + period.to,
        "Продаж · " + summary.salesCount,
        "Выручка · " + money(summary.revenue),
        "Оплачено по заказам · " + money(summary.received),
        "Долг клиентов · " + money(summary.debt),
        "Поступления денег · " + money(summary.income),
        "Расходы · " + money(summary.expenses),
        "Остаток сейчас · " + format.format(stockSummary.units) + " ед.",
        "Позиций с низким запасом · " + stockSummary.lowStockCount,
      ].join("\n"),
      back(periods),
    );
  }
  async function open(ctx: Context, key: string) {
    try {
      await page(ctx, key);
    } catch {
      console.error("Could not display ERP data");
      await ctx.reply("Не удалось загрузить данные. Попробуйте ещё раз.", { reply_markup: home() });
    }
  }
  bot.command(["start", "help"], (ctx) => open(ctx, "home"));
  for (const key of ["catalog", "reports", "recent"]) bot.command(key, (ctx) => open(ctx, key));
  bot.callbackQuery(/^(home|catalog(:\d{1,7})?|reports(:(1|7|30))?|recent)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await open(ctx, ctx.callbackQuery.data);
  });
  bot.on("callback_query:data", (ctx) =>
    ctx.answerCallbackQuery({ text: "Откройте актуальное меню командой /start" }),
  );
  return bot;
}
