import { allowed, type Operation } from "../../../backend/src/ledger/contract";
import {
  ApiError,
  roles,
  type Category,
  type Employee,
  type Finance,
  type Inventory,
  type Movement,
  type Partner,
  type Period,
  type Product,
  type Purchase,
  type Sale,
  type StockRow,
  type Transfer,
  type User,
  type Warehouse,
} from "../../../backend/src/ledger/model";
import type { Report } from "../../../backend/src/ledger/analytics";
import type { LocalSession } from "../browser/accounts";

export const onPages = import.meta.env?.MODE === "pages";
const serverBase = (import.meta.env?.VITE_API_URL || "/api").replace(/\/+$/, "");
export type ServerSession = { user: User; token: string; api: string };
export type Session = LocalSession | ServerSession;
export type Workspace = {
  products: Product[];
  archive: Product[];
  warehouses: Warehouse[];
  categories: Category[];
  stock: StockRow[];
  partners: Partner[];
  employees: Employee[];
  sales: Sale[];
  purchases: Purchase[];
  finances: Finance[];
  movements: Movement[];
  inventories: Inventory[];
  transfers: Transfer[];
  report: Report | null;
};
const sessionKey = onPages ? "pulse.session.pages.2" : "pulse.session.api.2";

export function readSession(): Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? "null") as Session | null;
    if (!value?.token || !value.user || !roles.includes(value.user.role)) return null;
    if ("company" in value) return onPages && value.company.id ? value : null;
    if (!onPages && value.api !== serverBase) return null;
    if (onPages && address(value.api) !== value.api) return null;
    return value;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session));
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // When sessionStorage is blocked, the session only lasts until reload.
  }
}
export function address(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Укажите полный адрес сервера, включая https://");
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw new Error("Для подключения нужен HTTPS или локальный сервер");
  const path = url.pathname.replace(/\/+$/, "");
  return url.origin + (path.endsWith("/api") ? path : path + "/api");
}
async function request<T>(api: string, path: string, token?: string, method = "GET", body?: unknown): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", "Bearer " + token);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(api + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(
      0,
      method === "GET"
        ? "Сервер недоступен. Проверьте подключение"
        : "Сервер не ответил. Обновите список перед повторной отправкой",
    );
  }
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null)
    throw new ApiError(response.status, result?.error ?? "Сервер не вернул данные предприятия");
  return result as T;
}

export async function serverLogin(email: string, password: string, base?: string): Promise<ServerSession> {
  const api = onPages ? address(base ?? "") : serverBase;
  if (onPages) {
    const status = await request<{ service: string; status: string }>(api, "/health");
    if (status.service !== "enterprise-api" || status.status !== "ok")
      throw new Error("По этому адресу нет доступного сервера «Пульс»");
  }
  const login = await request<{ user: User; token: string; scope?: string }>(
    api,
    "/auth/login",
    undefined,
    "POST",
    { email, password },
  );
  if (login.scope === "telegram:read")
    throw new Error("Для входа в приложение используйте свою учётную запись сотрудника");
  if (!login.user || !login.token) throw new Error("Не удалось открыть сессию");
  return { ...login, api };
}

export async function send<T = unknown>(
  session: Session,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  if ("api" in session) return request<T>(session.api, path, session.token, method, body);
  const local = await import("../browser/commands");
  if (method === "GET") return local.readLocal(session, (get) => get(path) as T);
  return (await local.changeLocal(session, method, path, body)) as T;
}

export async function loadWorkspace(session: Session, period: Period): Promise<Workspace> {
  const query = new URLSearchParams({ ...period, offsetMinutes: String(-new Date().getTimezoneOffset()) });
  const urls: Record<keyof Workspace, string> = {
    products: "/products",
    archive: "/products/archive",
    warehouses: "/warehouses",
    categories: "/categories",
    stock: "/stock",
    partners: "/partners",
    employees: "/auth/users",
    sales: "/sales",
    purchases: "/purchases",
    finances: "/finances",
    movements: "/movements?limit=200",
    inventories: "/inventory-counts",
    transfers: "/transfers",
    report: "/reports?" + query,
  };
  const keys = Object.keys(urls) as (keyof Workspace)[];
  const can = (path: string) => allowed(("GET " + path.split("?")[0]) as Operation, session.user.role);
  const missing = (key: keyof Workspace) => (key === "report" ? null : []);
  type Journal = { items: Movement[]; total: number };
  function assemble(values: unknown[]) {
    return Object.fromEntries(keys.map((k, i) => [k, values[i]])) as Workspace;
  }
  if ("company" in session) {
    const local = await import("../browser/commands");
    return local.readLocal(session, (get, user) => {
      if (user.id !== session.user.id || user.role !== session.user.role) throw new ApiError(401, "Войдите снова");
      return assemble(
        keys.map((key) => {
          if (!can(urls[key])) return missing(key);
          const result = get(urls[key]);
          if (key !== "movements") return result;
          const { items, total } = result as Journal;
          for (let offset = 200; offset < total; offset += 200)
            items.push(...(get(urls[key] + "&offset=" + offset) as Journal).items);
          return items;
        }),
      );
    });
  }
  const me = await send<{ userId: number; role: string }>(session, "GET", "/auth/me");
  if (me.userId !== session.user.id || me.role !== session.user.role) throw new ApiError(401, "Войдите снова");
  return assemble(
    await Promise.all(
      keys.map(async (key) => {
        if (!can(urls[key])) return missing(key);
        const result = await send(session, "GET", urls[key]);
        if (key !== "movements") return result;
        const { items, total } = result as Journal;
        for (let offset = 200; offset < total; offset += 200)
          items.push(...(await send<Journal>(session, "GET", urls[key] + "&offset=" + offset)).items);
        return items;
      }),
    ),
  );
}
