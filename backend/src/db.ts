import { migrate } from "./ledger/schema.js";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hash } from "bcryptjs";
import { adminSettings } from "./config.js";
import { fileURLToPath } from "node:url";

const postgresMode = Boolean(process.env.DATABASE_URL);
const dbPath = resolve(
  fileURLToPath(new URL("../", import.meta.url)),
  process.env.DATABASE_PATH ?? "data/enterprise.db",
);
if (!postgresMode) mkdirSync(dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(postgresMode ? ":memory:" : dbPath);
if (!postgresMode) {
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

  migrate(db);

  const admin = adminSettings();
  if (admin) {
    const existingAdmin = db.prepare("SELECT id FROM users WHERE email = ?").get(admin.email);
    if (!existingAdmin) {
      const passwordHash = await hash(admin.password, 12);
      db.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'admin')").run(
        admin.email,
        admin.name,
        passwordHash,
      );
    }
  }

  if (!db.prepare("SELECT 1 FROM users WHERE active=1 AND role='admin'").get())
    throw new Error("An administrator is required. Run npm run setup or check .env.");

  if (
    process.env.SEED_CATALOG === "true" &&
    !db
      .prepare(
        "SELECT 1 FROM products UNION ALL SELECT 1 FROM warehouses UNION ALL SELECT 1 FROM partners UNION ALL SELECT 1 FROM categories LIMIT 1",
      )
      .get()
  ) {
    db.exec("BEGIN");
    try {
      const product = db.prepare(`
      INSERT INTO products (sku, name, category, purchase_price, sale_price, min_stock)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
      const products = [
        ["NB-001", "Ноутбук ProBook 15", "Электроника", 58900, 74990, 5],
        ["MN-024", "Монитор 24″ IPS", "Электроника", 13200, 17990, 8],
        ["KB-105", "Клавиатура беспроводная", "Аксессуары", 2100, 3490, 12],
        ["MS-208", "Мышь эргономичная", "Аксессуары", 1450, 2490, 15],
        ["DS-500", "Док-станция USB-C", "Аксессуары", 6200, 8990, 6],
        ["CH-410", "Офисное кресло Flex", "Мебель", 11800, 16900, 4],
      ];
      for (const row of products) product.run(...row);

      const warehouse = db.prepare("INSERT INTO warehouses (name, address, responsible) VALUES (?, ?, ?)");
      warehouse.run("Склад А", "Основная площадка", "Кладовщик");
      warehouse.run("Склад Б", "Торговый зал", "Менеджер");

      const partner = db.prepare("INSERT INTO partners (type, name, inn, phone, email) VALUES (?, ?, ?, ?, ?)");
      partner.run("client", "Розничный покупатель", "", "", "client001@example.test");
      partner.run("client", "Компания «Север»", "", "", "client002@example.test");
      partner.run("supplier", "Поставщик «Контур»", "", "", "supplier001@example.test");

      const stock = db.prepare("INSERT INTO stock (product_id, warehouse_id, quantity) VALUES (?, ?, ?)");
      const quantities = [
        [1, 1, 18],
        [1, 2, 4],
        [2, 1, 31],
        [2, 2, 7],
        [3, 1, 44],
        [3, 2, 12],
        [4, 1, 53],
        [4, 2, 18],
        [5, 1, 11],
        [5, 2, 3],
        [6, 1, 8],
        [6, 2, 2],
      ];
      for (const row of quantities) stock.run(...row);

      const opening = db.prepare(
        "INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('receipt', ?, ?, ?, 'Начальный остаток')",
      );
      for (const row of quantities) opening.run(...row);

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  db.exec(`
  INSERT OR IGNORE INTO categories (name)
  SELECT DISTINCT category FROM products WHERE active = 1 AND TRIM(category) <> '';
`);
}
