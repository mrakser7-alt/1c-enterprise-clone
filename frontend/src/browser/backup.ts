import { ApiError } from "../../../backend/src/ledger/model";
import type { Sqlite } from "../../../backend/src/ledger/schema";
import { digest, identify, register, type LocalSession, type Registration } from "./accounts";
import { access } from "./storage";

// A backup carries business records only. Users, hashes and active sessions
// are deliberately excluded. Restore creates its own book and administrator.
const tables = [
  "categories",
  "warehouses",
  "products",
  "partners",
  "stock",
  "sales",
  "purchases",
  "sale_items",
  "purchase_items",
  "sale_payments",
  "stock_transfers",
  "stock_transfer_items",
  "inventory_counts",
  "inventory_count_items",
  "movements",
  "finance_operations",
] as const;
const header = new TextEncoder().encode("PULSE01");
const maxSize = 32 * 1024 * 1024;

async function backupKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 12 || password.length > 200)
    throw new Error("Пароль копии должен содержать от 12 до 200 символов");
  const source = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600_000, salt },
    source,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createBackup(session: LocalSession, password: string) {
  const fingerprint = await digest(session.token);
  const bytes = await access(session.company.id, false, (db) => {
    if (identify(db, fingerprint).role !== "admin") throw new ApiError(403, "Нужны права администратора");
    const rows = Object.fromEntries(tables.map((t) => [t, db.prepare("SELECT * FROM " + t).all()]));
    return new TextEncoder().encode(JSON.stringify(rows));
  });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  if (bytes.length + header.length + 44 > maxSize) throw new Error("Размер копии превышает 32 МБ");
  const key = await backupKey(password, salt);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, bytes),
  );
  const file = new Uint8Array(header.length + salt.length + iv.length + encrypted.length);
  file.set(header);
  file.set(salt, header.length);
  file.set(iv, header.length + 16);
  file.set(encrypted, header.length + 28);
  return file;
}

function populate(db: Sqlite, contents: unknown) {
  if (!contents || typeof contents !== "object") throw new Error();
  for (const table of tables) {
    const rows = (contents as Record<string, unknown>)[table];
    if (!Array.isArray(rows)) throw new Error();
    // Only the schema of the freshly created database supplies SQL identifiers.
    const fields = db
      .prepare("PRAGMA table_info(" + table + ")")
      .all()
      .map((row) => String(row.name));
    const query = db.prepare(
      "INSERT INTO " + table + "(" + fields.join(",") + ") VALUES (" + fields.map(() => "?").join(",") + ")",
    );
    for (const row of rows) {
      if (!row || typeof row !== "object" || Object.keys(row).length !== fields.length) throw new Error();
      const values = fields.map((field) => row[field]);
      if (!values.every((x) => typeof x === "string" || Number.isFinite(x) || x === null)) throw new Error();
      query.run(...values);
    }
  }
  if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error();
  if (db.prepare("SELECT 1 FROM sales WHERE paid_amount>total OR status NOT IN ('completed','draft')").get())
    throw new Error();
}

export async function restoreBackup(file: Blob, password: string, profile: Registration) {
  if (file.size > maxSize || file.size < header.length + 44) throw new Error("Выберите копию «Пульса» до 32 МБ");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!header.every((value, i) => value === bytes[i])) throw new Error("Неизвестный формат копии");
  const salt = bytes.slice(header.length, header.length + 16);
  const iv = bytes.slice(header.length + 16, header.length + 28);
  const key = await backupKey(password, salt);
  let contents: unknown;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: header },
      key,
      bytes.slice(header.length + 28),
    );
    contents = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error("Неверный пароль копии или повреждённый файл");
  }
  return register(profile, undefined, (db) => {
    try {
      populate(db, contents);
    } catch {
      throw new Error("Не удалось восстановить документы. Проверьте копию");
    }
  });
}
