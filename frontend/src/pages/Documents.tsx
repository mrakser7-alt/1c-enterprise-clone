import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CircleDollarSign, Wallet } from "lucide-react";
import { Add, Badge, EntryActions, FilterSelect, SearchBox, Table } from "../components/Common";
import { asDate, dayKey } from "../../../backend/src/ledger/model";
import {
  periodName,
  cents,
  date,
  matches,
  money,
  paymentNames,
  type Context,
  type Purchase,
  type Sale,
} from "../lib/ui";

export function Heading({ title, hint, children }: { title: string; hint: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{hint}</p>
      </div>
      <div className="tools">{children}</div>
    </div>
  );
}
export function SaleActions({ ctx, sale }: { ctx: Context; sale: Sale }) {
  if (sale.status === "draft")
    return ctx.can("POST /sales/:id/complete") ? (
      <div className="row-actions">
        <button
          className="secondary small"
          disabled={ctx.busy}
          onClick={() =>
            ctx.open({
              type: "confirm",
              prompt: {
                title: "Провести продажу?",
                detail:
                  sale.number +
                  " · " +
                  money(sale.total) +
                  ". Товары спишутся со склада «" +
                  sale.warehouse +
                  "».",
                label: "Провести",
                action: () =>
                  ctx.save(
                    "POST",
                    "/sales/" + sale.id + "/complete",
                    { revision: sale.revision },
                    "Продажа проведена, остатки списаны",
                  ),
              },
            })
          }
        >
          Провести
        </button>
        <EntryActions
          ctx={ctx}
          type="sale"
          id={sale.id}
          name={sale.number}
          revision={sale.revision}
          remove="/sales"
        />
      </div>
    ) : null;
  return sale.debt > 0 && ctx.can("POST /sales/:id/payments") ? (
    <button className="secondary small" onClick={() => ctx.open({ type: "payment", id: sale.id })}>
      Принять оплату
    </button>
  ) : null;
}
export function PurchaseActions({ ctx, purchase }: { ctx: Context; purchase: Purchase }) {
  if (purchase.status !== "draft") return null;
  return (
    <div className="row-actions">
      {ctx.can("POST /purchases/:id/receive") && (
        <button
          className="secondary small"
          disabled={ctx.busy}
          onClick={() =>
            ctx.open({
              type: "confirm",
              prompt: {
                title: "Принять товары?",
                detail:
                  purchase.number +
                  " · " +
                  purchase.warehouse +
                  ". Количество увеличится на " +
                  purchase.items.reduce((sum, i) => sum + i.quantity, 0) +
                  " ед.",
                label: "Принять на склад",
                action: () =>
                  ctx.save(
                    "POST",
                    "/purchases/" + purchase.id + "/receive",
                    { revision: purchase.revision },
                    "Поступление проведено, остатки обновлены",
                  ),
              },
            })
          }
        >
          Провести поступление
        </button>
      )}
      {ctx.can("DELETE /purchases/:id") && (
        <EntryActions
          ctx={ctx}
          type="purchase"
          id={purchase.id}
          name={purchase.number}
          revision={purchase.revision}
          remove="/purchases"
        />
      )}
    </div>
  );
}
export function WarehouseFilter({ ctx }: { ctx: Context }) {
  return (
    <FilterSelect
      label="Фильтр по складу"
      value={ctx.filter.warehouse}
      onChange={(warehouse) => ctx.setFilter({ warehouse })}
      options={[["", "Все склады"], ...ctx.data.warehouses.map((w) => [w.id, w.name] as [number, string])]}
    />
  );
}
export function Sales({ ctx }: { ctx: Context }) {
  const { query, status, warehouse } = ctx.filter;
  const rows = ctx.data.sales.filter(
    (s) =>
      matches(query, s.number, s.client, s.warehouse, ...s.items.map((i) => i.product + " " + i.sku)) &&
      (!warehouse || s.warehouseId === Number(warehouse)) &&
      (!status ||
        s.status === status ||
        (s.status === "completed" && (status === "debt" ? s.debt > 0 : s.paymentStatus === status))),
  );
  return (
    <>
      <Heading title="Продажи" hint="Заказы клиентов, отгрузки и оплаты">
        {ctx.can("POST /sales") && <Add ctx={ctx} type="sale" label="Новая продажа" />}
      </Heading>
      <Table
        ctx={ctx}
        rows={rows}
        name="sales"
        title="Заказы"
        empty="Нет подходящих продаж"
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Номер, клиент или товар" />
            <WarehouseFilter ctx={ctx} />
            <FilterSelect
              label="Статус продажи"
              value={status}
              onChange={(status) => ctx.setFilter({ status })}
              options={[
                ["", "Все статусы"],
                ["draft", "Черновики"],
                ["completed", "Проведены"],
                ["debt", "Есть долг"],
                ["paid", "Оплачены"],
                ["partially_paid", "Частичная оплата"],
                ["unpaid", "Без оплаты"],
              ]}
            />
          </>
        }
        columns={[
          {
            label: "Заказ",
            value: (s) => s.number,
            display: (s) => (
              <button className="link" onClick={() => ctx.open({ type: "saleInfo", id: s.id })}>
                {s.number}
              </button>
            ),
          },
          {
            label: "Дата",
            value: (s) => s.completedAt ?? s.createdAt,
            display: (s) => date(s.completedAt ?? s.createdAt),
          },
          { label: "Клиент", value: (s) => s.client },
          { label: "Склад", value: (s) => s.warehouse },
          { label: "Сумма, ₽", value: (s) => s.total, display: (s) => <b>{money(s.total)}</b>, numeric: true },
          {
            label: "Статус",
            value: (s) => (s.status === "draft" ? "Черновик" : "Проведена"),
            display: (s) =>
              s.status === "draft" ? <Badge tone="gray">Черновик</Badge> : <Badge>Проведена</Badge>,
          },
          {
            label: "Оплата",
            value: (s) => (s.status === "draft" ? "" : paymentNames[s.paymentStatus]),
            display: (s) =>
              s.status === "draft" ? (
                "—"
              ) : (
                <Badge tone={s.debt ? "amber" : "green"}>{paymentNames[s.paymentStatus]}</Badge>
              ),
          },
          {
            label: "Долг, ₽",
            value: (s) => (s.status === "draft" ? null : s.debt),
            display: (s) => (s.debt ? money(s.debt) : "—"),
            numeric: true,
          },
        ]}
        actions={(s) => <SaleActions ctx={ctx} sale={s} />}
      />
    </>
  );
}

export function Purchases({ ctx }: { ctx: Context }) {
  const { query, status, warehouse } = ctx.filter;
  const rows = ctx.data.purchases.filter(
    (p) =>
      (!status || status === p.status) &&
      (!warehouse || p.warehouseId === Number(warehouse)) &&
      matches(query, p.number, p.supplier, p.warehouse, ...p.items.map((i) => i.product + " " + i.sku)),
  );
  return (
    <>
      <Heading title="Закупки" hint="Заказы поставщикам и поступления на склад">
        {ctx.can("POST /purchases") && <Add ctx={ctx} type="purchase" label="Новая закупка" />}
      </Heading>
      <Table
        ctx={ctx}
        rows={rows}
        name="purchases"
        title="Закупки"
        empty="Нет подходящих закупок"
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Номер, поставщик или товар" />
            <WarehouseFilter ctx={ctx} />
            <FilterSelect
              label="Статус закупки"
              value={status}
              onChange={(status) => ctx.setFilter({ status })}
              options={[
                ["", "Все статусы"],
                ["draft", "Ожидают поступления"],
                ["received", "Поступили"],
              ]}
            />
          </>
        }
        columns={[
          {
            label: "Номер",
            value: (p) => p.number,
            display: (p) => (
              <button className="link" onClick={() => ctx.open({ type: "purchaseInfo", id: p.id })}>
                {p.number}
              </button>
            ),
          },
          {
            label: "Дата",
            value: (p) => p.receivedAt ?? p.createdAt,
            display: (p) => date(p.receivedAt ?? p.createdAt),
          },
          { label: "Поставщик", value: (p) => p.supplier },
          { label: "Склад", value: (p) => p.warehouse },
          {
            label: "Состав",
            value: (p) => p.items.map((i) => i.product + " × " + i.quantity).join(", "),
            display: (p) => (
              <span className="clip">{p.items.map((i) => i.product + " × " + i.quantity).join(", ")}</span>
            ),
          },
          { label: "Сумма, ₽", value: (p) => p.total, display: (p) => <b>{money(p.total)}</b>, numeric: true },
          {
            label: "Статус",
            value: (p) => (p.status === "draft" ? "Черновик" : "Поступило"),
            display: (p) =>
              p.status === "draft" ? <Badge tone="amber">Черновик</Badge> : <Badge>Поступило</Badge>,
          },
        ]}
        actions={(p) => <PurchaseActions ctx={ctx} purchase={p} />}
      />
    </>
  );
}

export function Finance({ ctx }: { ctx: Context }) {
  const { query, status } = ctx.filter;
  const [periodOnly, setPeriodOnly] = useState(false);
  const items = ctx.data.finances.filter((f) => {
    const day = dayKey(asDate(f.createdAt), -new Date().getTimezoneOffset());
    return (
      (!periodOnly || (day >= ctx.period.from && day <= ctx.period.to)) &&
      matches(query, f.description, f.category, f.document)
    );
  });
  const rows = items.filter((f) => !status || status === f.type);
  const total = (type: "income" | "expense") =>
    items.filter((f) => f.type === type).reduce((sum, f) => sum + cents(f.amount), 0) / 100;
  const income = total("income"),
    expenses = total("expense");
  const debt = ctx.data.sales.reduce((sum, s) => sum + cents(s.debt), 0) / 100;
  return (
    <>
      <Heading
        title="Финансы"
        hint="Оплаты клиентов регистрируются автоматически. Остальные расходы вводятся по документу."
      >
        <Add ctx={ctx} type="expense" label="Новый расход" />
      </Heading>
      <div className="metrics">
        <article>
          <span>
            <ArrowDownLeft size={17} />
            Поступления
          </span>
          <strong>{money(income)}</strong>
        </article>
        <article>
          <span>
            <ArrowUpRight size={17} />
            Расходы
          </span>
          <strong>{money(expenses)}</strong>
        </article>
        <article className="highlight">
          <span>
            <Wallet size={17} />
            Денежный поток
          </span>
          <strong>{money(income - expenses)}</strong>
        </article>
        <button onClick={() => ctx.navigate("sales", { status: "debt" })}>
          <span>
            <CircleDollarSign size={17} />
            Все долги клиентов
          </span>
          <strong>{money(debt)}</strong>
        </button>
      </div>
      <Table
        ctx={ctx}
        name="cash"
        rows={rows}
        title="Движение денег"
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Операция или документ" />
            <FilterSelect
              value={status}
              label="Вид операции"
              onChange={(status) => ctx.setFilter({ status })}
              options={[
                ["", "Все операции"],
                ["income", "Поступления"],
                ["expense", "Расходы"],
              ]}
            />
            <FilterSelect
              value={periodOnly ? "period" : ""}
              label="Период журнала"
              onChange={(v) => setPeriodOnly(Boolean(v))}
              options={[
                ["", "За всё время"],
                ["period", periodName(ctx.period)],
              ]}
            />
          </>
        }
        columns={[
          { label: "Дата", value: (f) => f.createdAt, display: (f) => date(f.createdAt) },
          { label: "Операция", value: (f) => f.description },
          { label: "Категория", value: (f) => f.category },
          {
            label: "Документ",
            value: (f) => f.document,
            display: (f) => {
              const sale = f.type === "income" && ctx.data.sales.find((s) => s.number === f.document);
              return sale ? (
                <button className="link" onClick={() => ctx.open({ type: "saleInfo", id: sale.id })}>
                  {f.document}
                </button>
              ) : (
                f.document || "—"
              );
            },
          },
          {
            label: "Сумма, ₽",
            value: (f) => (f.type === "income" ? f.amount : -f.amount),
            numeric: true,
            display: (f) => (
              <b className={f.type === "income" ? "positive" : "negative"}>
                {f.type === "income" ? "+" : "−"}
                {money(f.amount)}
              </b>
            ),
          },
        ]}
      />
    </>
  );
}
