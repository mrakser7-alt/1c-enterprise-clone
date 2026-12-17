import { compare, hash } from "bcryptjs";
import { employeeSchema, loginSchema } from "../../../backend/src/ledger/contract";
import { ApiError, type User } from "../../../backend/src/ledger/model";
import { migrate, type Sqlite } from "../../../backend/src/ledger/schema";
import { access, type Company } from "./storage";
import { fillExample } from "./catalog";

export type LocalSession = { token: string; user: User; company: Company; expiresAt: number };
export const example: Company = { id: "starter", name: "Торговый дом «Орбита»", protected: false };
export type Registration = { name: string; email: string; password: string; company: string };

export async function digest(token: string) {
  const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(sha), (b) => b.toString(16).padStart(2, "0")).join("");
}
function setup(db: Sqlite) {
  migrate(db);
  db.exec(`CREATE TABLE IF NOT EXISTS browser_sessions (
    fingerprint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    role TEXT NOT NULL, expires INTEGER NOT NULL
  )`);
}
async function issue(
  target: Company | string,
  getAccount: (db: Sqlite, company: Company, fresh: boolean) => User,
) {
  const token = crypto.randomUUID() + crypto.randomUUID();
  const fingerprint = await digest(token);
  return access(target, true, (db, company, fresh) => {
    setup(db);
    const user = getAccount(db, company, fresh);
    const expiresAt = Date.now() + 8 * 3600000;
    db.prepare("DELETE FROM browser_sessions WHERE expires<=?").run(Date.now());
    db.prepare("INSERT INTO browser_sessions(fingerprint,user_id,role,expires) VALUES (?,?,?,?)").run(
      fingerprint,
      user.id,
      user.role,
      expiresAt,
    );
    return { token, user, company, expiresAt };
  });
}
export function identify(db: Sqlite, fingerprint: string) {
  const user = db
    .prepare(
      `SELECT u.name,u.id,u.email,u.role FROM users u JOIN browser_sessions s ON u.id=s.user_id
    AND u.role=s.role WHERE s.fingerprint=? AND s.expires>? AND u.active=1`,
    )
    .get(fingerprint, Date.now()) as User | undefined;
  if (!user) throw new ApiError(401, "Войдите снова. Сессия истекла или изменились права доступа");
  return user;
}

export async function resume(session: LocalSession) {
  const fingerprint = await digest(session.token);
  return access(session.company.id, true, (db, company) => {
    setup(db);
    const user = identify(db, fingerprint);
    const expiresAt = Number(
      db.prepare("SELECT expires FROM browser_sessions WHERE fingerprint=?").get(fingerprint)?.expires,
    );
    return { user, company, token: session.token, expiresAt };
  });
}
export function openExample() {
  return issue({ ...example }, (db, company, fresh) => {
    if (company.protected) throw new ApiError(401, "Для входа нужен пароль администратора");
    const owner: User = { id: 1, name: "Владелец", email: "", role: "admin" };
    if (fresh) {
      db.prepare("INSERT INTO users (id,name,email,role,password_hash) VALUES (1,?,'','admin','')").run(
        owner.name,
      );
      fillExample(db, owner);
    }
    return owner;
  });
}
export async function register(input: Registration, current?: LocalSession, populate?: (db: Sqlite) => void) {
  const fields = employeeSchema.safeParse({ ...input, role: "admin" });
  if (!fields.success || input.company.trim().length < 2 || input.company.trim().length > 100)
    throw new ApiError(400, "Проверьте название, имя, email и пароль (от 12 символов, до 72 байт)");
  const { name, email, password } = fields.data;
  const passwordHash = await hash(password, 12);
  const target = current?.company.id ?? { id: crypto.randomUUID(), name: input.company.trim(), protected: true };
  const existing = current ? await digest(current.token) : "";
  return issue(target, (db, company, fresh) => {
    if (fresh && !current) {
      db.prepare("INSERT INTO users (id,email,name,password_hash,role) VALUES (1,?,?,?,'admin')").run(
        email,
        name,
        passwordHash,
      );
      populate?.(db);
    } else {
      if (!current || company.protected || identify(db, existing).id !== 1)
        throw new ApiError(403, "У предприятия уже есть администратор");
      db.prepare("UPDATE users SET email=?,name=?,password_hash=? WHERE id=1").run(email, name, passwordHash);
      db.exec("DELETE FROM browser_sessions");
      company.protected = true;
      company.name = input.company.trim();
    }
    return { id: 1, email, name, role: "admin" };
  });
}
export async function signIn(id: string, email: string, password: string) {
  const input = loginSchema.safeParse({ email, password });
  const denied = new ApiError(401, "Неверная почта или пароль");
  if (!input.success) throw denied;
  const lookup = (db: Sqlite) =>
    db
      .prepare("SELECT id,name,email,role,password_hash AS hash FROM users WHERE email=? AND active=1")
      .get(input.data.email) as (User & { hash: string }) | undefined;
  const record = await access(id, false, lookup);
  if (!record?.hash || !(await compare(password, record.hash))) throw denied;
  return issue(id, (db) => {
    const row = lookup(db);
    if (!row || row.hash !== record.hash) throw denied;
    return { id: row.id, name: row.name, email: row.email, role: row.role };
  });
}
export async function signOut(session: LocalSession) {
  const fingerprint = await digest(session.token);
  return access(session.company.id, true, (db) => {
    db.prepare("DELETE FROM browser_sessions WHERE fingerprint=?").run(fingerprint);
  });
}
