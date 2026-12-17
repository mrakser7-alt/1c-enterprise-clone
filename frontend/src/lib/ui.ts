import type { ComponentType, ReactNode } from "react";
import { allowed, type Operation } from "../../../backend/src/ledger/contract";
import { asDate, dayKey, shiftDay, type Period, type Role } from "../../../backend/src/ledger/model";
import type { Workspace, Session } from "./client";

export type {
  Role,
  Period,
  Product,
  Category,
  Employee,
  Warehouse,
  StockRow,
  Partner,
  Sale,
  Purchase,
  Finance,
  Payment,
  Movement,
} from "../../../backend/src/ledger/model";
export {
  roleNames,
  roles,
  lineTotal,
  balance,
  cents,
  roundMoney,
  shiftDay,
  validDay,
} from "../../../backend/src/ledger/model";
export type { Report, Day } from "../../../backend/src/ledger/analytics";
export type Page =
  | "dashboard"
  | "products"
  | "warehouse"
  | "sales"
  | "purchases"
  | "finance"
  | "reports"
  | "partners"
  | "employees";
export type DialogKind =
  | "sale"
  | "purchase"
  | "payment"
  | "expense"
  | "product"
  | "category"
  | "warehouse"
  | "partner"
  | "employee"
  | "transfer"
  | "inventory"
  | "writeoff"
  | "saleInfo"
  | "purchaseInfo"
  | "notifications"
  | "profile"
  | "companies"
  | "register"
  | "protect"
  | "productInfo"
  | "help"
  | "confirm"
  | "backup";
export type Dialog = {
  type: DialogKind;
  id?: number;
  productId?: number;
  warehouseId?: number;
  prompt?: { title: string; detail: string; label: string; action: () => Promise<void> };
};
export type Icon = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
export type Filter = {
  query?: string;
  status?: string;
  warehouse?: string;
  category?: string;
  movement?: string;
  tab?: string;
};
export type Context = {
  page: Page;
  session: Session;
  data: Workspace;
  period: Period;
  filter: Filter;
  busy: boolean;
  can: (key: Operation) => boolean;
  navigate: (page: Page, filter?: Filter) => void;
  setFilter: (filter: Filter) => void;
  open: (dialog: Dialog | null) => void;
  changePeriod: (period: Period) => void;
  save: (method: string, path: string, body: unknown, message: string, after?: Page) => Promise<void>;
  flash: (message: string) => void;
  signOut: () => void;
  enter: (session: Session) => void;
};
export const roleCan = (role: Role) => (key: Operation) => allowed(key, role);
export const titles: Record<Page, string> = {
  dashboard: "Обзор предприятия",
  products: "Номенклатура",
  warehouse: "Склад",
  sales: "Продажи",
  purchases: "Закупки",
  finance: "Финансы",
  reports: "Отчёты",
  partners: "Контрагенты",
  employees: "Сотрудники",
};
export const routes: Record<Page, Operation> = {
  dashboard: "GET /dashboard",
  products: "GET /products",
  warehouse: "GET /stock",
  sales: "GET /sales",
  purchases: "GET /purchases",
  finance: "GET /finances",
  reports: "GET /reports",
  partners: "GET /partners",
  employees: "GET /auth/users",
};
export const methodNames = { transfer: "Перевод", card: "Карта", cash: "Наличные" };
export const movementNames = {
  writeoff: "Списание",
  transfer: "Перемещение",
  sale: "Продажа",
  receipt: "Поступление",
  inventory: "Инвентаризация",
};
export const paymentNames = { paid: "Оплачено", partially_paid: "Частично", unpaid: "Ожидает оплаты" };
export const fmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const fractional = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (amount: number) => {
  const rounded = Math.round(amount * 100) / 100;
  return (Number.isInteger(rounded) ? fmt : fractional).format(rounded) + " ₽";
};
const plurals = new Intl.PluralRules("ru-RU");
export function salesCount(n: number) {
  const form = plurals.select(n);
  return fmt.format(n) + " " + (form === "one" ? "продажа" : form === "few" ? "продажи" : "продаж");
}
export const compact = (value: number) =>
  new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 }).format(value);
export const today = () => dayKey(new Date(), -new Date().getTimezoneOffset());
export const lastDays = (days: number): Period => ({ from: shiftDay(today(), 1 - days), to: today() });
export const month = (): Period => ({ from: today().slice(0, 7) + "-01", to: today() });
export const date = (value: string) =>
  asDate(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
export const shortDate = (key: string) =>
  new Date(key + "T12:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
export const periodName = (period: Period) => {
  const current = today().slice(0, 4);
  const format = (day: string) => shortDate(day) + (day.slice(0, 4) === current ? "" : " " + day.slice(0, 4));
  return period.from === period.to ? format(period.to) : format(period.from) + " – " + format(period.to);
};
export const matches = (query: string | undefined, ...parts: unknown[]) =>
  !query?.trim() || parts.join(" ").toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"));
export const quantityAt = (data: Workspace, id: number, warehouseId: number) =>
  (data.stock.length ? data.stock : data.report?.stock)?.find(
    (row) => row.productId === id && row.warehouseId === warehouseId,
  )?.quantity ?? 0;
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Не удалось выполнить операцию");
export type Cell = string | number | null | undefined;
export type Sheet = Cell[][];
export type Column<T> = {
  label: string;
  value: (row: T) => Cell;
  display?: (row: T) => ReactNode;
  numeric?: boolean;
  csvOnly?: boolean;
};

export function encodeCSV(rows: Sheet) {
  function escape(value: Cell) {
    const raw = typeof value === "number" ? String(value).replace(".", ",") : String(value ?? "");
    const safe = typeof value === "string" && (/^[\t\r\n]/.test(raw) || /^\s*[=+@-]/.test(raw)) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return "\ufeff" + rows.map((row) => row.map(escape).join(";")).join("\r\n");
}
export function downloadCSV(name: string, rows: Sheet) {
  downloadFile(
    new Blob([encodeCSV(rows)], { type: "text/csv;charset=utf-8" }),
    "puls-" + name + "-" + today() + ".csv",
  );
}

export function downloadFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
