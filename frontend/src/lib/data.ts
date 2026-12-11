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

export type Movement = {
  id: number;
  type: "receipt" | "sale" | "transfer" | "inventory";
  product: string;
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

export type Dashboard = {
  metrics: { revenue: number; profit: number; stockValue: number; lowStock: number };
  salesByDay: Array<{ day: string; value: number }>;
};

const demoDateTime = (daysAgo: number, hour: number, minute: number) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, minute, 0, 0);
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  return `${day} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:00`;
};
const demoDayLabel = (daysAgo: number) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
};

export const demoProducts: Product[] = [
  { id: 1, sku: "NB-001", name: "Ноутбук ProBook 15", category: "Электроника", unit: "шт.", purchase_price: 58900, sale_price: 74990, min_stock: 5, stock: 22 },
  { id: 2, sku: "MN-024", name: "Монитор 24″ IPS", category: "Электроника", unit: "шт.", purchase_price: 13200, sale_price: 17990, min_stock: 8, stock: 38 },
  { id: 3, sku: "KB-105", name: "Клавиатура беспроводная", category: "Аксессуары", unit: "шт.", purchase_price: 2100, sale_price: 3490, min_stock: 12, stock: 56 },
  { id: 4, sku: "MS-208", name: "Мышь эргономичная", category: "Аксессуары", unit: "шт.", purchase_price: 1450, sale_price: 2490, min_stock: 15, stock: 71 },
  { id: 5, sku: "DS-500", name: "Док-станция USB-C", category: "Аксессуары", unit: "шт.", purchase_price: 6200, sale_price: 8990, min_stock: 6, stock: 14 },
  { id: 6, sku: "CH-410", name: "Офисное кресло Flex", category: "Мебель", unit: "шт.", purchase_price: 11800, sale_price: 16900, min_stock: 4, stock: 10 }
];

export const demoDashboard: Dashboard = {
  metrics: { revenue: 934120, profit: 286340, stockValue: 3275400, lowStock: 2 },
  salesByDay: [
    { day: demoDayLabel(6), value: 84000 }, { day: demoDayLabel(5), value: 121000 },
    { day: demoDayLabel(4), value: 97000 }, { day: demoDayLabel(3), value: 158000 },
    { day: demoDayLabel(2), value: 149980 }, { day: demoDayLabel(1), value: 178430 },
    { day: demoDayLabel(0), value: 132600 }
  ]
};

export const demoMovements: Movement[] = [
  { id: 1, type: "transfer", product: "Клавиатура беспроводная", warehouse: "Склад Б", quantity: 6, document: "Демо-перемещение 003", createdAt: demoDateTime(0, 10, 5) },
  { id: 2, type: "sale", product: "Монитор 24″ IPS", warehouse: "Склад А", quantity: -2, document: "Демо-продажа 002", createdAt: demoDateTime(1, 13, 15) },
  { id: 3, type: "receipt", product: "Ноутбук ProBook 15", warehouse: "Склад А", quantity: 10, document: "Демо-поступление 001", createdAt: demoDateTime(2, 9, 30) }
];

export const demoFinances: Finance[] = [
  { id: 1, type: "expense", category: "Логистика", amount: 12600, description: "Пример транспортных расходов", document: "Демо-расход 003", createdAt: demoDateTime(0, 11, 40) },
  { id: 2, type: "income", category: "Продажи", amount: 28450, description: "Пример оплаты продажи", document: "Демо-оплата 002", createdAt: demoDateTime(1, 19, 0) },
  { id: 3, type: "income", category: "Продажи", amount: 149980, description: "Пример оплаты продажи", document: "Демо-оплата 001", createdAt: demoDateTime(2, 14, 20) }
];

const apiBase = import.meta.env.MODE === "pages" ? "/api" : import.meta.env.VITE_API_URL ?? "/api";

async function request<T>(path: string, fallback: T): Promise<T> {
  try {
    const response = await fetch(`${apiBase}${path}`);
    if (!response.ok) throw new Error(String(response.status));
    return await response.json() as T;
  } catch {
    return fallback;
  }
}

export const api = {
  dashboard: () => request<Dashboard>("/dashboard", demoDashboard),
  products: () => request<Product[]>("/products", demoProducts),
  movements: () => request<Movement[]>("/movements", demoMovements),
  finances: () => request<Finance[]>("/finances", demoFinances)
};
