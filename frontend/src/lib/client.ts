export type Role = "admin" | "director" | "accountant" | "manager" | "storekeeper";
export type Session = { token: string; user: { id: number; name: string; email: string; role: Role } };

const apiBase = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/+$/, "");
const sessionKey = "pulse.session.v1";
let token: string | undefined;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(sessionKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (typeof parsed.token !== "string" || !parsed.user || typeof parsed.user.name !== "string") return null;
    token = parsed.token;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  token = session.token;
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
}

export function clearSession(): void {
  token = undefined;
  sessionStorage.removeItem(sessionKey);
}

export async function apiRequest<T>(path: string, options: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers = new Headers({ accept: "application/json" });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.auth !== false && token) headers.set("authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(12_000)
    });
  } catch {
    throw new ApiError("Не удалось связаться с сервером. Проверьте, запущен ли API.", 0);
  }

  const result = response.status === 204 ? undefined : await response.json().catch(() => undefined) as unknown;
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error
      : `Запрос завершился ошибкой (${response.status})`;
    if (response.status === 401 && options.auth !== false) {
      clearSession();
      window.dispatchEvent(new CustomEvent("pulse:session-expired"));
    }
    throw new ApiError(message, response.status);
  }
  return result as T;
}

export async function login(email: string, password: string): Promise<Session> {
  const session = await apiRequest<Session>("/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false
  });
  saveSession(session);
  return session;
}

export const roleNames: Record<Role, string> = {
  admin: "Администратор",
  director: "Директор",
  accountant: "Бухгалтер",
  manager: "Менеджер",
  storekeeper: "Кладовщик"
};
