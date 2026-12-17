import { emptyDay, type Day, type Report } from "../../../backend/src/ledger/analytics";
import { asDate, dayKey, shiftDay, type Product } from "../../../backend/src/ledger/model";
import type { Workspace } from "./client";
import { shortDate } from "./ui";

// Show every day, even when there were no operations. For longer periods,
// group dates into at most 93 buckets and retain the exact range for tooltips.
export function chartPoints(report: Report) {
  const { from, to } = report.period;
  const span = Math.floor((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const bucket = Math.max(1, Math.ceil(span / 93));
  const rows = Array.from({ length: Math.ceil(span / bucket) }, (_, i) => emptyDay(shiftDay(from, i * bucket)));
  for (const point of report.revenueByDay) {
    const row = rows[Math.floor((Date.parse(point.day) - Date.parse(from)) / 86400000 / bucket)];
    if (row)
      for (const key of ["revenue", "received", "income", "expenses", "sold", "supplied", "salesCount"] as const)
        row[key] += point[key];
  }
  return rows.map((r, i) => {
    const end = i === rows.length - 1 ? to : shiftDay(r.day, bucket - 1);
    const label = (day: string) => (span > 330 ? day.slice(5, 7) + "." + day.slice(0, 4) : shortDate(day));
    return { ...r, end, tick: label(r.day), range: bucket === 1 ? shortDate(r.day) : r.day + " — " + end };
  });
}
type ChartProduct = Pick<Product, "id">;
export function productPoints(
  report: Report,
  data: Pick<Workspace, "purchases" | "sales">,
  product?: ChartProduct,
  offset = -new Date().getTimezoneOffset(),
  warehouseId?: number,
) {
  if (!product && !warehouseId) return chartPoints(report);
  const values = new Map<string, Day>();
  function add(time: string, key: "sold" | "supplied", n: number) {
    const day = dayKey(asDate(time), offset);
    if (day < report.period.from || day > report.period.to) return;
    const row = values.get(day) ?? emptyDay(day);
    row[key] += n;
    values.set(day, row);
  }
  for (const doc of data.sales)
    if (doc.status === "completed" && (!warehouseId || doc.warehouseId === warehouseId))
      for (const line of doc.items)
        if (!product || line.productId === product.id)
          add(doc.completedAt ?? doc.createdAt, "sold", line.quantity);
  for (const doc of data.purchases)
    if (doc.status === "received" && (!warehouseId || doc.warehouseId === warehouseId))
      for (const line of doc.items)
        if (!product || line.productId === product.id)
          add(doc.receivedAt ?? doc.createdAt, "supplied", line.quantity);
  return chartPoints({ ...report, revenueByDay: [...values.values()] });
}

// Stock is a running balance. Never sum successive snapshots as turnover.
export function stockPoints(
  report: Report,
  data: Pick<Workspace, "movements">,
  product?: ChartProduct,
  warehouseId?: number,
  offset = -new Date().getTimezoneOffset(),
) {
  const includes = (r: { productId: number; warehouseId: number }) =>
    (!product || r.productId === product.id) && (!warehouseId || r.warehouseId === warehouseId);
  const opening = report.turnover.filter(includes).reduce((sum, r) => sum + r.opening, 0);
  const changes = new Map<string, number>();
  for (const m of data.movements) {
    if (!includes(m)) continue;
    const day = dayKey(asDate(m.createdAt), offset);
    if (day < report.period.from || day > report.period.to) continue;
    changes.set(day, (changes.get(day) ?? 0) + m.quantity);
  }
  const dated = [...changes.entries()].sort(([a], [b]) => a.localeCompare(b));
  let index = 0,
    closing = opening;
  return chartPoints({ ...report, revenueByDay: [] }).map((point) => {
    while (index < dated.length && dated[index][0] <= point.end) {
      closing += dated[index][1];
      index++;
    }
    return { ...point, opening, closing };
  });
}
