import { useEffect, useId, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  ArrowUpRight,
  Boxes,
  CalendarDays,
  Check,
  ClipboardList,
  CreditCard,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { productPoints, stockPoints } from "../lib/analytics";
import { asDate, dayKey } from "../../../backend/src/ledger/model";
import { Add, Empty, Export, FilterSelect, Table, SearchBox } from "../components/Common";
import { alerts, Alerts } from "../components/Navigation";
import {
  compact,
  date,
  fmt,
  lastDays,
  money,
  month,
  periodName,
  salesCount,
  validDay,
  matches,
  type Context,
  type Report,
  type Sheet,
} from "../lib/ui";
import { Movements } from "./Directories";
import { Heading, WarehouseFilter } from "./Documents";

function PeriodPicker({ ctx }: { ctx: Context }) {
  const { period } = ctx;
  const [draft, setDraft] = useState(period);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState("");
  useEffect(() => setDraft(period), [period]);
  const first = lastDays(7);
  const choices = [
    { label: "Сегодня", value: lastDays(1) },
    { label: "7 дней", value: first },
    { label: "30 дней", value: lastDays(30) },
    { label: "Этот месяц", value: month() },
  ];
  const same = choices.filter(({ value }) => value.from === period.from && value.to === period.to);
  const selected = same.find((c) => c.label === choice) ?? same[0];
  return (
    <section className="period">
      <div className="segments" aria-label="Быстрый выбор периода">
        {choices.map(({ label, value }) => (
          <button
            key={label}
            aria-pressed={selected?.label === label}
            onClick={() => {
              ctx.changePeriod(value);
              setChoice(label);
              setDraft(value);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="period-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!validDay(draft.from) || !validDay(draft.to) || draft.from > draft.to) {
            setError("Проверьте начало и конец периода");
            return;
          }
          setError("");
          setChoice("");
          ctx.changePeriod(draft);
        }}
      >
        <CalendarDays size={16} />
        <input
          aria-label="Период с"
          required
          type="date"
          value={draft.from}
          onChange={(event) => setDraft({ ...draft, from: event.target.value })}
        />
        <span>–</span>
        <input
          aria-label="Период по"
          required
          type="date"
          value={draft.to}
          onChange={(event) => setDraft({ ...draft, to: event.target.value })}
        />
        <button className="secondary small" type="submit">
          <Check size={15} />
          Применить
        </button>
      </form>
      {error && (
        <span className="form-error" role="alert">
          {error}
        </span>
      )}
    </section>
  );
}

const modes = {
  sales: { label: "Продажи", primary: "revenue", secondary: "income", first: "Выручка", second: "Оплаты" },
  goods: { label: "Товары", primary: "sold", secondary: "supplied", first: "Продано", second: "Поступило" },
  stock: { label: "Остатки", primary: "closing", secondary: "opening", first: "На конец", second: "На начало" },
  cash: { label: "Деньги", primary: "income", secondary: "expenses", first: "Поступления", second: "Расходы" },
} as const;
function Chart({ ctx, report }: { ctx: Context; report: Report }) {
  const [mode, setMode] = useState<keyof typeof modes>("sales");
  const [sku, setSku] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const gradient = useId().replaceAll(":", "");
  const { primary, secondary, first, second } = modes[mode];
  const physical = mode === "goods" || mode === "stock";
  const choices = useMemo(() => {
    const catalog = new Map(
      ctx.data.products.map((p) => [p.id, { id: p.id, sku: p.sku, name: p.name, unit: p.unit }]),
    );
    for (const row of report.turnover)
      if (!catalog.has(row.productId))
        catalog.set(row.productId, {
          id: row.productId,
          sku: row.sku,
          name: row.name + " (архив)",
          unit: row.unit,
        });
    return [...catalog.values()];
  }, [ctx.data.products, report]);
  const product = physical ? choices.find((p) => p.sku === sku) : undefined;
  const warehouseId = physical ? ctx.data.warehouses.find((w) => w.id === Number(warehouse))?.id : undefined;
  const format = (n: number) => (physical ? fmt.format(n) + " " + (product?.unit ?? "ед.") : money(n));
  const daily = useMemo(
    () =>
      mode === "stock"
        ? stockPoints(report, ctx.data, product, warehouseId)
        : productPoints(report, ctx.data, product, undefined, warehouseId).map((p) => ({
            ...p,
            closing: 0,
            opening: 0,
          })),
    [mode, product, warehouseId, report, ctx.data],
  );
  const sum = (key: typeof primary | typeof secondary) =>
    mode === "stock" ? (daily.at(-1)?.[key] ?? 0) : daily.reduce((s, d) => s + d[key], 0);
  const single = daily.length === 1;
  const noValues = !daily.some((row) => row[primary] || row[secondary]);
  return (
    <section className="panel trend">
      <div className="panel-title">
        <h2>Динамика оборота</h2>
        <div className="segments">
          {(Object.keys(modes) as Array<keyof typeof modes>)
            .filter((k) => k !== "stock" || ctx.can("GET /movements"))
            .map((k) => (
              <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>
                {modes[k].label}
              </button>
            ))}
        </div>
      </div>
      {physical && (
        <div className="chart-filters">
          <FilterSelect
            label="Товар на графике"
            value={product?.sku}
            onChange={setSku}
            options={[
              ["", "Все товары"],
              ...choices.map((p) => [p.sku, p.name + " · " + p.sku] as [string, string]),
            ]}
          />
          <FilterSelect
            label="Склад на графике"
            value={warehouseId?.toString()}
            onChange={setWarehouse}
            options={[["", "Все склады"], ...ctx.data.warehouses.map((w) => [w.id, w.name] as [number, string])]}
          />
        </div>
      )}
      <div className="legend">
        <span>
          <i />
          {first}
          <b>{format(sum(primary))}</b>
        </span>
        <span>
          <i />
          {second}
          <b>{format(sum(secondary))}</b>
        </span>
      </div>
      <div
        className="chart"
        role="img"
        aria-label={first + " " + format(sum(primary)) + ", " + second + " " + format(sum(secondary))}
      >
        {noValues ? (
          <Empty>
            {mode === "stock" ? "Остатки на конец каждого дня нулевые" : "За выбранный период операций нет"}
          </Empty>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily} margin={{ top: 12, bottom: 0, right: 16, left: 0 }}>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#9bce2a" stopOpacity={0.38} />
                  <stop offset="100%" stopColor="#acf524" stopOpacity={0.015} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#e8ebe4" strokeDasharray="4 4" />
              <XAxis
                dataKey="tick"
                axisLine={false}
                tickLine={false}
                tickMargin={10}
                minTickGap={20}
                interval="preserveStartEnd"
                padding={single ? undefined : { left: 4, right: 4 }}
              />
              <YAxis
                tickFormatter={compact}
                allowDecimals={!physical}
                tickLine={false}
                axisLine={false}
                width={58}
                tickCount={5}
              />
              <Tooltip
                formatter={(v) => format(Number(v))}
                labelFormatter={(_, p) => p?.[0]?.payload?.range ?? ""}
                cursor={{ stroke: "#a7b493", strokeDasharray: "4 4" }}
                contentStyle={{ borderRadius: 12, border: "1px solid #e1e6dc", boxShadow: "0 6px 24px #172e1810" }}
              />
              <Area
                type={mode === "stock" ? "stepAfter" : "monotone"}
                name={mode === "stock" ? "Остаток" : first}
                dataKey={primary}
                stroke="#578204"
                strokeWidth={2.8}
                fill={"url(#" + gradient + ")"}
                dot={{ r: single ? 5 : daily.length < 10 ? 3 : 0, strokeWidth: 1.6, fill: "#fff" }}
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                name={second}
                dataKey={secondary}
                stroke="#7365cf"
                strokeWidth={2.2}
                strokeDasharray="5 4"
                fill="none"
                dot={single ? { r: 3 } : false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      {single && !noValues && (
        <small className="hint-inline">
          За один день видна одна точка. Выберите неделю для сравнения по дням.
        </small>
      )}
      {mode === "stock" && !single && !noValues && (
        <small className="hint-inline">
          Остаток на конец каждого интервала. Пунктир показывает запас на начало периода.
        </small>
      )}
    </section>
  );
}

function Metrics({ report, overview = false }: { report: Report; overview?: boolean }) {
  const { summary: s, stockSummary: stock } = report;
  const cards: [LucideIcon, string, string, string, string][] = [
    [
      ArrowUpRight,
      "Выручка",
      money(s.revenue),
      salesCount(s.salesCount) + " · " + fmt.format(s.sold) + " ед.",
      "lime",
    ],
    [Wallet, "Оплачено", money(s.received), "По продажам периода", "purple"],
    [CreditCard, "Долг клиентов", money(s.debt), "По продажам периода", "amber"],
    overview
      ? [Boxes, "Запасы сейчас", money(stock.purchaseValue), fmt.format(stock.units) + " ед. · по закупке", "blue"]
      : [ShoppingBag, "Средний чек", money(s.averageCheck), "По проведённым продажам", "blue"],
  ];
  return (
    <section className="metrics">
      {cards.map(([Icon, label, value, detail, color], index) => (
        <article key={label} className={index === 0 ? "highlight" : ""}>
          <span>
            <span className={"tile " + color}>
              <Icon size={18} />
            </span>
            {label}
          </span>
          <strong>{value}</strong>
          <small>{detail}</small>
        </article>
      ))}
    </section>
  );
}
function summaryCSV(report: Report): Sheet {
  const { period, summary, revenueByDay, popularProducts, stockByWarehouse, stock } = report;
  return [
    ["С", period.from, "По", period.to],
    ["Продажи", "Выручка, ₽", "Оплачено по продажам, ₽", "Долг, ₽", "Средний чек, ₽", "Продано", "Поступило"],
    [
      summary.salesCount,
      summary.revenue,
      summary.received,
      summary.debt,
      summary.averageCheck,
      summary.sold,
      summary.supplied,
    ],
    [],
    [
      "Дата",
      "Продаж",
      "Выручка, ₽",
      "Оплачено по продажам, ₽",
      "Поступления денег, ₽",
      "Расходы, ₽",
      "Продано",
      "Поступило",
    ],
    ...revenueByDay.map((d) => [
      d.day,
      d.salesCount,
      d.revenue,
      d.received,
      d.income,
      d.expenses,
      d.sold,
      d.supplied,
    ]),
    [],
    ["Артикул", "Товар", "Продано", "Ед.", "Выручка, ₽", "Заказов"],
    ...popularProducts.map((p) => [p.sku, p.name, p.quantitySold, p.unit, p.revenue, p.salesCount]),
    [],
    ["Склад", "В наличии позиций", "Единиц", "Стоимость, ₽"],
    ...stockByWarehouse.map((w) => [w.warehouse, w.productCount, w.units, w.purchaseValue]),
    [],
    ["Склад", "Артикул", "Товар", "Остаток", "Закупка, ₽", "Минимум по всем складам"],
    ...stock.map((p) => [p.warehouse, p.sku, p.name, p.quantity, p.purchasePrice, p.minStock]),
    [],
    [
      "Обороты за период",
      "Склад",
      "Артикул",
      "Ед.",
      "На начало",
      "Приход",
      "Продано",
      "Списано",
      "Перемещено на склад",
      "Перемещено со склада",
      "Сверка",
      "На конец",
    ],
    ...report.turnover.map((r) => [
      r.name,
      r.warehouse,
      r.sku,
      r.unit,
      r.opening,
      r.incoming,
      r.sold,
      r.writtenOff,
      r.transferIn,
      r.transferOut,
      r.correction,
      r.closing,
    ]),
  ];
}

function Ranking({ ctx, report }: { ctx: Context; report: Report }) {
  const top = report.popularProducts;
  return (
    <section className="panel ranking">
      <div className="panel-title">
        <h2>Популярные товары</h2>
        <span className="count">{top.length}</span>
      </div>
      {!top.length && <Empty>После первой продажи здесь появятся товары</Empty>}
      {top.map((p) => {
        const row = (
          <>
            <span>
              <b>{p.name}</b>
              <small>
                {p.quantitySold} {p.unit} · {money(p.revenue)}
              </small>
              <span className="bar">
                <i style={{ width: (100 * p.quantitySold) / top[0].quantitySold + "%" }} />
              </span>
            </span>
          </>
        );
        return ctx.data.products.some((item) => item.id === p.productId) ? (
          <button
            className="rank-item"
            key={p.productId}
            onClick={() => ctx.open({ type: "productInfo", id: p.productId })}
          >
            {row}
          </button>
        ) : (
          <div className="rank-item" key={p.productId}>
            {row}
          </div>
        );
      })}
    </section>
  );
}

export function Overview({ ctx }: { ctx: Context }) {
  const [welcome, showWelcome] = useState(() => {
    try {
      return sessionStorage.getItem("pulse.start.dismissed") !== "yes";
    } catch {
      return true;
    }
  });
  const report = ctx.data.report;
  if (!report) return <Empty>Нет доступа к обзору</Empty>;
  const canSell = ctx.can("POST /sales");
  const needsSetup =
    !ctx.data.products.length ||
    !ctx.data.warehouses.length ||
    !ctx.data.partners.some((p) => p.type === "supplier") ||
    !ctx.data.partners.some((p) => p.type === "client");
  return (
    <>
      <Heading title="Обзор предприятия" hint={"Показатели за период · " + periodName(report.period)}>
        <Export ctx={ctx} name="overview" rows={summaryCSV(report)} />
        {canSell ? (
          <Add ctx={ctx} type="sale" label="Новая продажа" />
        ) : (
          <Add ctx={ctx} type="expense" label="Новый расход" />
        )}
      </Heading>
      {welcome && "company" in ctx.session && !ctx.session.company.protected && (
        <div className="company-start">
          <span>
            <b>«Орбита»</b> содержит учебные документы. Изменения сохраняются в этом браузере.
          </span>
          <button className="text-button" onClick={() => ctx.open({ type: "register" })}>
            <Plus size={15} />
            Создать своё предприятие
          </button>
          <button
            className="icon-btn"
            aria-label="Скрыть подсказку"
            onClick={() => {
              showWelcome(false);
              try {
                sessionStorage.setItem("pulse.start.dismissed", "yes");
              } catch {
                /* Storage is disabled. */
              }
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {needsSetup && (
        <section className="setup panel">
          <h2>Начните с учёта запасов</h2>
          <p>Создайте категорию и товар, добавьте склад, поставщика и клиента. Затем примите первую закупку.</p>
          <div className="tools">
            {ctx.can("POST /categories") && <Add ctx={ctx} type="category" label="Категория" />}
            {ctx.can("POST /products") && <Add ctx={ctx} type="product" label="Товар" />}
            {ctx.can("POST /warehouses") && <Add ctx={ctx} type="warehouse" label="Склад" />}
            <Add ctx={ctx} type="partner" label="Контрагент" />
            <Add ctx={ctx} type="purchase" label="Закупка" />
          </div>
        </section>
      )}
      <PeriodPicker ctx={ctx} />
      <Metrics report={report} overview />
      <div className="dash-grid">
        <Chart ctx={ctx} report={report} />
        <section className="panel attention">
          <div className="panel-title">
            <h2>Требуют внимания</h2>
            <span className="count">{alerts(ctx).length}</span>
          </div>
          <Alerts ctx={ctx} preview />
        </section>
      </div>
      <div className="quick">
        {canSell && (
          <button onClick={() => ctx.open({ type: "sale" })}>
            <ShoppingCart size={18} />
            Создать продажу
          </button>
        )}
        <button onClick={() => ctx.open({ type: "purchase" })}>
          <Truck size={18} />
          Оформить закупку
        </button>
        {ctx.can("POST /transfers") && (
          <button onClick={() => ctx.open({ type: "transfer" })}>
            <ArrowRightLeft size={18} />
            Переместить товар
          </button>
        )}
        <button onClick={() => ctx.navigate("reports")}>
          <ClipboardList size={18} />
          Открыть отчёт
        </button>
      </div>
      {ctx.can("GET /movements") ? <Movements ctx={ctx} preview /> : <Ranking ctx={ctx} report={report} />}
    </>
  );
}

export function Reports({ ctx }: { ctx: Context }) {
  const report = ctx.data.report;
  if (!report) return <Empty>Нет доступа к отчётам</Empty>;
  const { period, stockSummary } = report;
  const rows = ctx.data.sales.filter((s) => {
    const day = dayKey(asDate(s.completedAt ?? s.createdAt), -new Date().getTimezoneOffset());
    return s.status === "completed" && day >= period.from && day <= period.to;
  });
  return (
    <>
      <Heading title="Отчёты" hint={"Продажи и движение денег · " + periodName(period)}>
        <Export ctx={ctx} name="report" rows={summaryCSV(report)} />
      </Heading>
      <PeriodPicker ctx={ctx} />
      <Metrics report={report} />
      <div className="dash-grid">
        <Chart ctx={ctx} report={report} />
        <Ranking ctx={ctx} report={report} />
      </div>
      <Table
        ctx={ctx}
        name="turnover"
        title="Обороты товаров за период"
        rows={report.turnover
          .filter(
            (t) =>
              (!ctx.filter.warehouse || Number(ctx.filter.warehouse) === t.warehouseId) &&
              matches(ctx.filter.query, t.sku, t.name, t.warehouse),
          )
          .map((t) => ({ ...t, id: t.productId + "-" + t.warehouseId }))}
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Товар или артикул" />
            <WarehouseFilter ctx={ctx} />
          </>
        }
        columns={[
          {
            label: "Товар",
            value: (r) => r.name,
            display: (r) =>
              ctx.data.products.some((p) => p.id === r.productId) ? (
                <button className="link" onClick={() => ctx.open({ type: "productInfo", id: r.productId })}>
                  {r.name}
                </button>
              ) : (
                r.name
              ),
          },
          { label: "Артикул", value: (r) => r.sku },
          { label: "Склад", value: (r) => r.warehouse },
          { label: "Ед.", value: (r) => r.unit },
          { label: "На начало", value: (r) => r.opening, numeric: true },
          { label: "Приход", value: (r) => r.incoming, numeric: true },
          { label: "Продано", value: (r) => r.sold, numeric: true },
          { label: "Списано", value: (r) => r.writtenOff, numeric: true },
          { label: "Перем. на склад", value: (r) => r.transferIn, numeric: true },
          { label: "Перем. со склада", value: (r) => r.transferOut, numeric: true },
          { label: "Сверка", value: (r) => r.correction, numeric: true },
          { label: "На конец", value: (r) => r.closing, numeric: true, display: (r) => <b>{r.closing}</b> },
        ]}
      />
      <Table
        ctx={ctx}
        name="report-sales"
        title="Продажи за период"
        rows={rows}
        columns={[
          {
            label: "Документ",
            value: (s) => s.number,
            display: (s) => (
              <button className="link" onClick={() => ctx.open({ type: "saleInfo", id: s.id })}>
                {s.number}
              </button>
            ),
          },
          {
            label: "Проведён",
            value: (s) => s.completedAt ?? s.createdAt,
            display: (s) => date(s.completedAt ?? s.createdAt),
          },
          { label: "Клиент", value: (s) => s.client },
          { label: "Выручка, ₽", value: (s) => s.total, numeric: true, display: (s) => money(s.total) },
          { label: "Оплачено, ₽", value: (s) => s.paidAmount, numeric: true, display: (s) => money(s.paidAmount) },
          { label: "Долг, ₽", value: (s) => s.debt, numeric: true, display: (s) => money(s.debt) },
        ]}
      />
      <Table
        ctx={ctx}
        name="report-stock"
        title="Остатки на текущий момент"
        rows={report.stockByWarehouse.map((w) => ({ ...w, id: w.warehouseId }))}
        tools={
          <span className="muted">
            {stockSummary.units} ед. · {money(stockSummary.purchaseValue)}
          </span>
        }
        columns={[
          {
            label: "Склад",
            value: (w) => w.warehouse,
            display: (w) =>
              ctx.can("GET /stock") ? (
                <button className="link" onClick={() => ctx.navigate("warehouse", { warehouse: String(w.id) })}>
                  {w.warehouse}
                </button>
              ) : (
                w.warehouse
              ),
          },
          { label: "Позиций в наличии", value: (w) => w.productCount, numeric: true },
          { label: "Единиц", value: (w) => w.units, numeric: true },
          {
            label: "Стоимость, ₽",
            value: (w) => w.purchaseValue,
            display: (w) => money(w.purchaseValue),
            numeric: true,
          },
        ]}
      />
    </>
  );
}
