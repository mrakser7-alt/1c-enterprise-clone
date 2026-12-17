import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  balance,
  cents,
  fmt,
  lineTotal,
  methodNames,
  money,
  quantityAt,
  type Context,
  type Dialog,
} from "../lib/ui";
import { Field, Select, type Option } from "./Common";
import { Editor } from "./Editor";

type DraftRow = {
  key: number;
  productId: number;
  quantity: string;
  discount: string;
  price: string;
  counted: string;
  expected: number;
};
const number = (input: string) => (input === "" ? 0 : Number(input));
export const methods = Object.entries(methodNames) as Option[];
export function DocumentForm({ ctx, dialog }: { ctx: Context; dialog: Dialog }) {
  const { products, warehouses, partners } = ctx.data;
  const sale = dialog.type === "sale",
    purchase = dialog.type === "purchase",
    transfer = dialog.type === "transfer",
    inventory = dialog.type === "inventory",
    writeoff = dialog.type === "writeoff";
  const clients = partners.filter((p) => p.type === (purchase ? "supplier" : "client"));
  const [original] = useState(() =>
    dialog.id ? (sale ? ctx.data.sales : ctx.data.purchases).find((d) => d.id === dialog.id) : undefined,
  );
  const latest = dialog.id
    ? (sale ? ctx.data.sales : ctx.data.purchases).find((d) => d.id === dialog.id)
    : undefined;
  const changed = Boolean(
    dialog.id && (!latest || latest.status !== "draft" || latest.revision !== original?.revision),
  );
  const [wh, setWh] = useState(
    original?.warehouseId ??
      dialog.warehouseId ??
      warehouses.find((w) => w.id === Number(ctx.filter.warehouse))?.id ??
      warehouses[0]?.id ??
      0,
  );
  const [target, setTarget] = useState(warehouses.find((w) => w.id !== wh)?.id ?? 0);
  const [draft, setDraft] = useState(Boolean(original));
  const [paid, setPaid] = useState("0");
  const [full, setFull] = useState(false);
  const [filter, setFilter] = useState("");
  const stock = (id: number) => quantityAt(ctx.data, id, wh);
  const missing = !products.length
    ? "Создайте первую карточку товара"
    : !warehouses.length
      ? "Добавьте склад"
      : transfer && warehouses.length < 2
        ? "Для перемещения нужен второй склад"
        : (sale || purchase) && !clients.length
          ? sale
            ? "Добавьте клиента в контрагенты"
            : "Добавьте поставщика в контрагенты"
          : "";
  function rowFor(productId: number, key: number, warehouseId = wh): DraftRow {
    const item = products.find((p) => p.id === productId);
    return {
      key,
      productId,
      quantity: "1",
      price: String((sale ? item?.sale_price : item?.purchase_price) ?? 0),
      expected: quantityAt(ctx.data, productId, warehouseId),
      counted: String(quantityAt(ctx.data, productId, warehouseId)),
      discount: "0",
    };
  }
  const [rows, setRows] = useState(() => {
    if (original)
      return original.items.map((line, key) => {
        const base = rowFor(line.productId, key);
        return {
          ...base,
          quantity: String(line.quantity),
          price: purchase ? String(line.price) : base.price,
          discount: "discount" in line ? String(line.discount) : "0",
        };
      });
    const available = sale || transfer || writeoff ? products.find((p) => stock(p.id) > 0) : undefined;
    return products.length ? [rowFor(dialog.productId ?? available?.id ?? products[0].id, 0)] : [];
  });
  const [key, setKey] = useState(rows.length);
  function patch(index: number, change: Partial<DraftRow>) {
    setRows(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  }
  function changeWarehouse(next: number) {
    setWh(next);
    if (next === target) setTarget(wh);
    if (inventory) setRows(rows.map((row) => rowFor(row.productId, row.key, next)));
  }
  const options = warehouses.map((w) => [w.id, w.name] as Option);
  const total =
    rows.reduce((sum, r) => sum + cents(lineTotal(number(r.price), number(r.quantity), number(r.discount))), 0) /
    100;
  const payment = draft ? 0 : full ? total : number(paid);
  const overpaid = sale && payment > total;
  const scarce =
    ((sale && !draft) || transfer || writeoff) && rows.some((r) => stock(r.productId) < number(r.quantity));
  const stale = inventory && rows.some((r) => r.expected !== stock(r.productId));
  const obsolete = rows.some((r) => {
    const product = products.find((p) => p.id === r.productId);
    return !product || (sale && product.sale_price !== number(r.price));
  });
  const title = original
    ? "Изменить " + original.number
    : sale
      ? "Новая продажа"
      : purchase
        ? "Новая закупка"
        : transfer
          ? "Перемещение"
          : writeoff
            ? "Списание товара"
            : "Инвентаризация";
  const label = original
    ? "Сохранить изменения"
    : sale
      ? draft
        ? "Сохранить черновик"
        : "Провести продажу"
      : purchase
        ? "Создать закупку"
        : transfer
          ? "Переместить"
          : writeoff
            ? "Списать со склада"
            : "Провести сверку";
  const next = !products.length ? "products" : !warehouses.length || transfer ? "warehouse" : "partners";
  const canCreate = ctx.can(
    next === "products" ? "POST /products" : next === "warehouse" ? "POST /warehouses" : "POST /partners",
  );
  const choices = products.filter(
    (p) =>
      !rows.some((r) => r.productId === p.id) &&
      (p.sku + " " + p.name).toLowerCase().includes(filter.toLowerCase().trim()),
  );
  const submit = async (data: FormData) => {
    const items = rows.map((r) => {
      const item = { productId: r.productId, quantity: number(r.quantity) };
      if (sale) return { ...item, discount: number(r.discount), expectedPrice: number(r.price) };
      if (purchase) return { ...item, price: number(r.price) };
      if (inventory)
        return { productId: r.productId, countedQuantity: number(r.counted), expectedQuantity: r.expected };
      return item;
    });
    const partyId = Number(data.get("party"));
    if (original)
      return ctx.save(
        "PATCH",
        (sale ? "/sales/" : "/purchases/") + original.id,
        { warehouseId: wh, items, revision: original.revision, [sale ? "clientId" : "supplierId"]: partyId },
        "Черновик обновлён",
      );
    if (sale)
      await ctx.save(
        "POST",
        "/sales",
        {
          clientId: partyId,
          warehouseId: wh,
          status: draft ? "draft" : "completed",
          items,
          initialPayment: payment,
          paymentMethod: data.get("method") ?? "transfer",
        },
        draft ? "Черновик сохранён" : "Продажа проведена · " + money(total),
        ctx.page === "sales" ? "sales" : undefined,
      );
    else if (purchase)
      await ctx.save(
        "POST",
        "/purchases",
        { supplierId: partyId, warehouseId: wh, items },
        "Заказ создан. Проведите поступление для пополнения склада",
        "purchases",
      );
    else if (writeoff)
      await ctx.save(
        "POST",
        "/writeoffs",
        { warehouseId: wh, reason: data.get("reason"), items },
        "Списание проведено",
        "warehouse",
      );
    else if (transfer)
      await ctx.save(
        "POST",
        "/transfers",
        { sourceWarehouseId: wh, destinationWarehouseId: target, items },
        "Товары перемещены",
        "warehouse",
      );
    else
      await ctx.save(
        "POST",
        "/inventory-counts",
        { warehouseId: wh, items },
        "Инвентаризация проведена",
        "warehouse",
      );
  };
  return (
    <Editor
      ctx={ctx}
      title={title}
      label={label}
      wide
      disabled={Boolean(
        missing ||
          changed ||
          scarce ||
          overpaid ||
          stale ||
          obsolete ||
          !rows.length ||
          !Number.isSafeInteger(cents(total)),
      )}
      onSubmit={submit}
    >
      {missing ? (
        <div className="hint">
          {missing}
          {canCreate ? (
            <button
              type="button"
              className="text-button"
              onClick={() =>
                ctx.navigate(next, next === "partners" ? { status: purchase ? "supplier" : "client" } : {})
              }
            >
              Открыть раздел
            </button>
          ) : (
            <p>Попросите администратора заполнить этот справочник.</p>
          )}
        </div>
      ) : (
        <>
          {!Number.isSafeInteger(cents(total)) && (
            <p className="alert" role="alert">
              Сумма документа слишком велика. Проверьте цену и количество.
            </p>
          )}
          {changed && (
            <p className="alert" role="alert">
              Документ уже изменён. Откройте актуальную версию заново.
            </p>
          )}
          {sale && original && (
            <p className="hint">При сохранении черновика цены обновятся по текущим карточкам. Проверьте сумму.</p>
          )}
          {sale && !original && (
            <Select
              label="Статус заказа"
              options={[
                ["completed", "Провести сразу"],
                ["draft", "Сохранить как черновик"],
              ]}
              value={draft ? "draft" : "completed"}
              onChange={(e) => setDraft(e.target.value === "draft")}
            />
          )}
          <div className="form-grid">
            {(sale || purchase) && (
              <Select
                label={sale ? "Клиент" : "Поставщик"}
                name="party"
                required
                defaultValue={
                  original
                    ? "clientId" in original
                      ? (original.clientId ?? undefined)
                      : original.supplierId
                    : undefined
                }
                options={clients.map((p) => [p.id, p.name])}
              />
            )}
            <Select
              label={transfer ? "Со склада" : "Склад"}
              options={options}
              value={wh}
              onChange={(e) => changeWarehouse(Number(e.target.value))}
              required
            />
            {transfer && (
              <Select
                label="На склад"
                options={options.filter(([id]) => id !== wh)}
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
                required
              />
            )}
          </div>
          {writeoff && (
            <Field
              label="Причина списания"
              name="reason"
              placeholder="Например, повреждение при перевозке"
              minLength={2}
              maxLength={240}
              required
            />
          )}
          {rows.map((row, index) => {
            const product = products.find((p) => p.id === row.productId);
            if (!product) return null;
            const available = stock(row.productId);
            const difference = number(row.counted) - available;
            return (
              <div key={row.key} className="document-row">
                <div className="line-head">
                  <Select
                    label={rows.length > 1 ? "Товар " + (index + 1) : "Товар"}
                    value={row.productId}
                    required
                    options={products
                      .filter((p) => p.id === row.productId || !rows.some((r) => r.productId === p.id))
                      .map((p) => [
                        p.id,
                        p.name +
                          " · " +
                          p.sku +
                          (sale || transfer || writeoff ? " · " + stock(p.id) + " " + p.unit : ""),
                      ])}
                    onChange={(e) => patch(index, rowFor(Number(e.target.value), row.key))}
                  />
                  {rows.length > 1 && (
                    <button
                      className="icon-btn danger-text"
                      type="button"
                      aria-label={"Убрать " + product.name}
                      onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
                    >
                      <Trash2 size={17} />
                    </button>
                  )}
                </div>
                <div className="form-grid">
                  {inventory ? (
                    <Field
                      label="Фактически пересчитано"
                      type="number"
                      min={0}
                      step={1}
                      max={1000000}
                      required
                      value={row.counted}
                      onChange={(e) => patch(index, { counted: e.target.value })}
                    />
                  ) : (
                    <Field
                      label="Количество"
                      type="number"
                      min={1}
                      max={1000000}
                      step={1}
                      required
                      value={row.quantity}
                      onChange={(e) => patch(index, { quantity: e.target.value })}
                    />
                  )}
                  {sale && (
                    <Field
                      label="Скидка, %"
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={row.discount}
                      required
                      onChange={(e) => patch(index, { discount: e.target.value })}
                    />
                  )}
                  {purchase && (
                    <Field
                      label="Цена закупки за единицу, ₽"
                      type="number"
                      min="0"
                      max={90000000000000}
                      step="0.01"
                      required
                      value={row.price}
                      onChange={(e) => patch(index, { price: e.target.value })}
                    />
                  )}
                </div>

                <div className="line-totals">
                  <span>
                    {sale && money(product.sale_price) + " за " + product.unit + " · "}
                    {inventory ? "По учёту " : "На складе "}
                    {available} {product.unit}
                  </span>
                  {(sale || purchase) && (
                    <b>{money(lineTotal(number(row.price), number(row.quantity), number(row.discount)))}</b>
                  )}
                  {inventory && (
                    <b className={difference < 0 ? "negative" : "positive"}>
                      Разница {difference > 0 ? "+" : ""}
                      {difference} {product.unit}
                    </b>
                  )}
                  {(transfer || writeoff) && (
                    <b>
                      Останется {fmt.format(available - number(row.quantity))} {product.unit}
                    </b>
                  )}
                </div>
                {((sale && !draft) || transfer || writeoff) && available < number(row.quantity) && (
                  <p role="alert" className="form-error">
                    Недостаточно товара на выбранном складе. Доступно {available} {product.unit}
                  </p>
                )}
              </div>
            );
          })}
          {rows.length < Math.min(products.length, inventory ? 500 : 200) && (
            <div className="add-row">
              {products.length > 10 && (
                <input
                  type="search"
                  aria-label="Поиск следующего товара"
                  value={filter}
                  placeholder="Артикул или название"
                  onChange={(e) => setFilter(e.target.value)}
                />
              )}
              <button
                type="button"
                className="secondary small"
                disabled={!choices.length}
                onClick={() => {
                  setRows([...rows, rowFor(choices[0].id, key)]);
                  setKey(key + 1);
                  setFilter("");
                }}
              >
                <Plus size={16} />
                {filter ? (choices[0]?.name ?? "Ничего не найдено") : "Добавить строку"}
              </button>
            </div>
          )}
          {sale && !draft && (
            <>
              <div className="form-grid">
                <Field
                  label="Оплата сейчас, ₽"
                  value={full ? total : paid}
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  disabled={full}
                  onChange={(e) => setPaid(e.target.value)}
                />
                <Select label="Способ оплаты" name="method" options={methods} disabled={!payment} />
              </div>
              <label className="checkbox">
                <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
                Оплатить полностью
              </label>
            </>
          )}
          {(purchase || draft) && (
            <p className="hint">
              {purchase
                ? "Остатки увеличатся после проведения поступления в разделе «Закупки»."
                : "Черновик не меняет остатки, долг и выручку. Провести его можно в разделе «Продажи»."}
            </p>
          )}
          {writeoff && (
            <p className="hint">
              Списание уменьшит запас без продажи и выручки. Причина сохранится в журнале движений.
            </p>
          )}
          {inventory && <p className="hint">После сверки на складе останется указанное фактическое количество.</p>}
          {(sale || purchase) && (
            <div className="total-block">
              <b>Итого {money(total)}</b>
              {sale && !draft && !overpaid && <span>Долг {money(balance(total, payment))}</span>}
            </div>
          )}
          {overpaid && (
            <p className="form-error" role="alert">
              Оплата превышает сумму продажи
            </p>
          )}
          {stale && (
            <p className="form-error" role="alert">
              Остатки изменились во время сверки. Откройте инвентаризацию заново и проверьте количество.
            </p>
          )}
          {obsolete && (
            <p className="form-error" role="alert">
              Карточка товара изменилась. Выберите товар заново.
            </p>
          )}
        </>
      )}
    </Editor>
  );
}
