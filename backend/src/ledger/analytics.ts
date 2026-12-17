import {
  ApiError,
  asDate,
  balance,
  cents,
  dayKey,
  lineTotal,
  roundMoney,
  shiftDay,
  type Finance,
  type Product,
  type Purchase,
  type Sale,
  type StockRow,
  type Warehouse,
  type Movement,
} from "./model.js";
import type { Input } from "./contract.js";

export type LedgerData = {
  products: Product[];
  warehouses: Warehouse[];
  stock: StockRow[];
  sales: Sale[];
  purchases: Purchase[];
  finances: Finance[];
  movements: Array<
    Pick<Movement, "productId" | "warehouseId" | "type" | "quantity" | "createdAt" | "product" | "unit"> & {
      sku: string;
    }
  >;
};
export type Day = {
  day: string;
  revenue: number;
  received: number;
  salesCount: number;
  sold: number;
  supplied: number;
  income: number;
  expenses: number;
};
export const emptyDay = (day: string): Day => ({
  day,
  revenue: 0,
  received: 0,
  salesCount: 0,
  sold: 0,
  supplied: 0,
  income: 0,
  expenses: 0,
});
type Popular = {
  productId: number;
  sku: string;
  name: string;
  unit: string;
  quantitySold: number;
  revenue: number;
  salesCount: number;
};

// Work backwards from today's balances so an older installation with
// pre-existing stock does not need a synthetic receipt for every item.
export function stockTurnover(data: LedgerData, from: string, to: string, offset: number) {
  const warehouses = new Map(data.warehouses.map((w) => [w.id, w.name]));
  const products = new Map(data.products.map((p) => [p.id, p]));
  const make = (productId: number, warehouseId: number, name: string, sku: string, unit: string, closing = 0) => ({
    productId,
    warehouseId,
    warehouse: warehouses.get(warehouseId) ?? "",
    name,
    sku,
    unit,
    closing,
    incoming: 0,
    sold: 0,
    writtenOff: 0,
    transferIn: 0,
    transferOut: 0,
    correction: 0,
  });
  const rows = new Map<string, ReturnType<typeof make>>();
  for (const s of data.stock)
    rows.set(
      s.productId + "-" + s.warehouseId,
      make(s.productId, s.warehouseId, s.name, s.sku, products.get(s.productId)?.unit ?? "", s.quantity),
    );
  for (const m of data.movements) {
    const day = dayKey(asDate(m.createdAt), offset);
    if (day < from) continue;
    const key = m.productId + "-" + m.warehouseId;
    const row = rows.get(key) ?? make(m.productId, m.warehouseId, m.product, m.sku, m.unit);
    if (day > to) row.closing -= m.quantity;
    else if (m.type === "receipt") row.incoming += m.quantity;
    else if (m.type === "sale") row.sold -= m.quantity;
    else if (m.type === "writeoff") row.writtenOff -= m.quantity;
    else if (m.type === "inventory") row.correction += m.quantity;
    else if (m.quantity > 0) row.transferIn += m.quantity;
    else row.transferOut -= m.quantity;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((row) => ({
      ...row,
      opening:
        row.closing - row.incoming + row.sold + row.writtenOff - row.transferIn + row.transferOut - row.correction,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru") || a.warehouse.localeCompare(b.warehouse, "ru"));
}

export function summarize(
  data: LedgerData,
  filter: Input<"GET /reports">,
  today = dayKey(new Date(), filter.offsetMinutes),
) {
  const from = filter.from ?? today.slice(0, 7) + "-01";
  const to = filter.to ?? today;
  if (from > to) throw new ApiError(400, "Дата начала позже даты окончания");
  const byDay = new Map<string, Day>();
  const rowFor = (value: string) => {
    const day = dayKey(asDate(value), filter.offsetMinutes);
    if (day < from || day > to) return;
    if (!byDay.has(day)) byDay.set(day, emptyDay(day));
    return byDay.get(day)!;
  };
  const ranking = new Map<number, Popular>();
  for (const sale of data.sales) {
    if (sale.status !== "completed") continue;
    const row = rowFor(sale.completedAt ?? sale.createdAt);
    if (!row) continue;
    row.revenue += cents(sale.total);
    row.received += cents(sale.paidAmount);
    row.salesCount++;
    for (const item of sale.items) {
      row.sold += item.quantity;
      const product = ranking.get(item.productId) ?? {
        productId: item.productId,
        sku: item.sku,
        name: item.product,
        unit: item.unit,
        quantitySold: 0,
        revenue: 0,
        salesCount: 0,
      };
      product.quantitySold += item.quantity;
      product.revenue += cents(lineTotal(item.price, item.quantity, item.discount));
      product.salesCount++;
      ranking.set(item.productId, product);
    }
  }
  for (const purchase of data.purchases) {
    if (purchase.status !== "received") continue;
    const row = rowFor(purchase.receivedAt ?? purchase.createdAt);
    if (row) row.supplied += purchase.items.reduce((sum, item) => sum + item.quantity, 0);
  }
  for (const entry of data.finances) {
    const row = rowFor(entry.createdAt);
    if (row) row[entry.type === "income" ? "income" : "expenses"] += cents(entry.amount);
  }
  const total = emptyDay("");
  const daily = [...byDay.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((row) => {
      for (const key of ["salesCount", "sold", "supplied", "revenue", "received", "income", "expenses"] as const)
        total[key] += row[key];
      return {
        ...row,
        revenue: row.revenue / 100,
        received: row.received / 100,
        income: row.income / 100,
        expenses: row.expenses / 100,
      };
    });
  const popularProducts = [...ranking.values()]
    .sort((a, b) => b.quantitySold - a.quantitySold || b.revenue - a.revenue || a.name.localeCompare(b.name, "ru"))
    .slice(0, 10)
    .map((p) => ({ ...p, revenue: p.revenue / 100 }));
  const balances = new Map(data.stock.map((s) => [s.productId + "-" + s.warehouseId, s.quantity]));
  const stockByWarehouse = data.warehouses.map((w) => ({
    warehouseId: w.id,
    warehouse: w.name,
    productCount: 0,
    units: 0,
    purchaseValue: 0,
  }));
  const stock = data.products.flatMap((p) =>
    stockByWarehouse.map((w) => {
      const quantity = balances.get(p.id + "-" + w.warehouseId) ?? 0;
      w.units += quantity;
      if (quantity > 0) w.productCount++;
      w.purchaseValue += quantity * cents(p.purchase_price);
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        warehouseId: w.warehouseId,
        warehouse: w.warehouse,
        quantity,
        minStock: p.min_stock,
        purchasePrice: p.purchase_price,
        totalQuantity: p.stock,
        lowStock: p.stock <= p.min_stock,
      };
    }),
  );
  const stockSummary = {
    units: data.products.reduce((sum, p) => sum + p.stock, 0),
    purchaseValue: stockByWarehouse.reduce((sum, w) => sum + w.purchaseValue, 0) / 100,
    lowStockCount: data.products.filter((p) => p.stock <= p.min_stock).length,
    productCount: data.products.length,
  };
  return {
    period: { from, to },
    summary: {
      salesCount: total.salesCount,
      revenue: total.revenue / 100,
      received: total.received / 100,
      debt: balance(total.revenue / 100, total.received / 100),
      averageCheck: total.salesCount ? Math.round(total.revenue / total.salesCount) / 100 : 0,
      sold: total.sold,
      supplied: total.supplied,
      income: total.income / 100,
      expenses: total.expenses / 100,
    },
    revenueByDay: daily,
    stockSummary,
    stock,
    turnover: stockTurnover(data, from, to, filter.offsetMinutes),
    stockByWarehouse: stockByWarehouse.map((w) => ({ ...w, purchaseValue: w.purchaseValue / 100 })),
    popularProducts,
  };
}
export type Report = ReturnType<typeof summarize>;

export function dashboard(data: LedgerData, { offsetMinutes }: Input<"GET /dashboard">) {
  const today = dayKey(new Date(), offsetMinutes);
  const from = shiftDay(today, -6);
  const month = summarize(data, { offsetMinutes }, today);
  const week = summarize(data, { offsetMinutes, from, to: today });
  const days = new Map(week.revenueByDay.map((row) => [row.day, row]));
  const formatter = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", timeZone: "UTC" });
  return {
    metrics: {
      revenue: month.summary.revenue,
      received: month.summary.income,
      expenses: month.summary.expenses,
      profit: roundMoney(month.summary.income - month.summary.expenses),
      stockValue: month.stockSummary.purchaseValue,
      lowStock: month.stockSummary.lowStockCount,
      debt: month.summary.debt,
    },
    salesByDay: Array.from({ length: 7 }, (_, i) => {
      const key = shiftDay(from, i);
      const entry = days.get(key) ?? emptyDay(key);
      return { ...entry, date: key, day: formatter.format(new Date(key + "T00:00:00Z")), value: entry.revenue };
    }),
  };
}
export type Dashboard = ReturnType<typeof dashboard>;
