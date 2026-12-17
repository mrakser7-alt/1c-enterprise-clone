export const roles = ["admin", "director", "accountant", "manager", "storekeeper"] as const;
export type Role = (typeof roles)[number];
export const roleNames: Record<Role, string> = {
  admin: "Администратор",
  director: "Директор",
  accountant: "Бухгалтер",
  manager: "Менеджер",
  storekeeper: "Кладовщик",
};

export type User = { id: number; name: string; email: string; role: Role };
export type Employee = User & { active: boolean; createdAt: string };
export type Category = { id: number; name: string };
export type Warehouse = { id: number; name: string; address: string; responsible: string };
export type Partner = {
  id: number;
  type: "client" | "supplier";
  name: string;
  inn: string | null;
  phone: string | null;
  email: string | null;
};
export type Product = {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  purchase_price: number;
  sale_price: number;
  min_stock: number;
  stock: number;
};
export type StockRow = {
  productId: number;
  sku: string;
  name: string;
  category: string;
  warehouseId: number;
  warehouse: string;
  quantity: number;
  minStock: number;
  purchasePrice: number;
};
export type Movement = {
  id: number;
  type: "receipt" | "sale" | "transfer" | "inventory" | "writeoff";
  productId: number;
  reason: string | null;
  product: string;
  unit: string;
  warehouseId: number;
  warehouse: string;
  quantity: number;
  document: string;
  createdAt: string;
};
export type Finance = {
  id: number;
  type: "income" | "expense";
  category: string;
  amount: number;
  description: string;
  document: string | null;
  createdAt: string;
};
export type Payment = {
  id: number;
  amount: number;
  method: "card" | "cash" | "transfer";
  reference: string | null;
  createdAt: string;
};
export type Line = {
  productId: number;
  product: string;
  sku: string;
  unit: string;
  quantity: number;
  price: number;
};
export type Sale = {
  revision: number;
  id: number;
  number: string;
  clientId: number | null;
  client: string;
  warehouseId: number;
  warehouse: string;
  status: "draft" | "completed";
  total: number;
  paidAmount: number;
  debt: number;
  paymentStatus: "paid" | "partially_paid" | "unpaid";
  createdAt: string;
  completedAt: string | null;
  items: Array<Line & { discount: number }>;
};
export type Purchase = {
  revision: number;
  id: number;
  number: string;
  supplierId: number;
  supplier: string;
  warehouseId: number;
  warehouse: string;
  status: "draft" | "received";
  total: number;
  createdAt: string;
  receivedAt: string | null;
  items: Line[];
};
export type Inventory = {
  id: number;
  number: string;
  warehouseId: number;
  warehouse: string;
  createdAt: string;
  items: Array<{
    productId: number;
    product: string;
    expectedQuantity: number;
    countedQuantity: number;
    difference: number;
  }>;
};
export type Transfer = {
  id: number;
  number: string;
  sourceWarehouseId: number;
  sourceWarehouse: string;
  destinationWarehouseId: number;
  destinationWarehouse: string;
  createdAt: string;
  items: Array<{ productId: number; product: string; quantity: number }>;
};
export type Period = { from: string; to: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const cents = (value: number) => Math.round(value * 100);
export const roundMoney = (value: number) => cents(value) / 100;
// Цены храним в рублях. Строку округляем один раз после процентной скидки.
export function lineTotal(price: number, quantity: number, discount = 0): number {
  if (
    ![cents(price), quantity, cents(discount)].every(Number.isSafeInteger) ||
    price < 0 ||
    quantity < 0 ||
    discount < 0 ||
    discount > 100
  )
    return 0;
  const raw = BigInt(cents(price)) * BigInt(quantity) * BigInt(10000 - cents(discount));
  return Number((raw + 5000n) / 10000n) / 100;
}

export function documentTotal(items: Array<{ price: number; quantity: number; discount?: number }>): number {
  const total = items.reduce((sum, item) => sum + cents(lineTotal(item.price, item.quantity, item.discount)), 0);
  if (!Number.isSafeInteger(total)) throw new ApiError(400, "Слишком большая сумма документа");
  return total / 100;
}

export function balance(total: number, paid: number): number {
  return Math.max(0, cents(total) - cents(paid)) / 100;
}

export function checkPrice(actual: number, expected?: number) {
  if (expected !== undefined && cents(actual) !== cents(expected))
    throw new ApiError(409, "Цена товара изменилась. Обновите список и проверьте сумму");
  return actual;
}

export function checkRevision(current: number, expected?: number) {
  if (expected !== undefined && current !== expected)
    throw new ApiError(409, "Документ уже изменён. Откройте его заново и проверьте строки");
}

export function asDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  return new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
}

export const dayKey = (date: Date, offset = 0) =>
  new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 10);
export const shiftDay = (day: string, days: number) =>
  dayKey(new Date(Date.parse(day + "T00:00:00Z") + 86400000 * days));
export function validDay(day: string): boolean {
  const parsed = new Date(day + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(parsed.getTime()) && dayKey(parsed) === day;
}

export function documentNumber(prefix: string): string {
  return (
    prefix + "-" + Date.now().toString(36).toUpperCase() + "-" + crypto.randomUUID().slice(0, 4).toUpperCase()
  );
}
