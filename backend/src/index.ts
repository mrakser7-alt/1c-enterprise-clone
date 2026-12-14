import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { compare, hash } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { db } from "./db.js";
import { bootstrapPostgresAdmin, prisma } from "./prisma.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters");
const jwtKey = new TextEncoder().encode(jwtSecret);

type Role = "admin" | "director" | "accountant" | "manager" | "storekeeper";
type AuthRequest = Request & { auth?: { userId: number; email: string; role: Role } };

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    if (prisma) await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", service: "enterprise-api", database: prisma ? "postgresql" : "sqlite" });
  } catch {
    res.status(503).json({ status: "error", service: "enterprise-api", database: "unavailable" });
  }
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(200)
});

app.post("/api/auth/login", async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const user = prisma
      ? await prisma.user.findFirst({ where: { email: email.trim().toLowerCase(), active: true } })
      : db.prepare("SELECT id, email, name, password_hash, role FROM users WHERE email = ? AND active = 1")
        .get(email.trim().toLowerCase()) as { id: number; email: string; name: string; password_hash: string; role: Role } | undefined;
    const passwordHash = user && ("passwordHash" in user ? user.passwordHash : user.password_hash);
    if (!user || !passwordHash || !(await compare(password, passwordHash))) {
      res.status(401).json({ error: "Неверный email или пароль" });
      return;
    }
    const token = await new SignJWT({ email: user.email, role: user.role })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(user.id))
      .setIssuedAt()
      .setExpirationTime("8h")
      .sign(jwtKey);
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (error) { next(error); }
});

app.use("/api", async (req: AuthRequest, res, next) => {
  if (req.path === "/health" || req.path === "/auth/login") return next();
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Требуется авторизация" });
    return;
  }
  try {
    const { payload } = await jwtVerify(authorization.slice(7), jwtKey, { algorithms: ["HS256"] });
    if (!payload.sub || typeof payload.email !== "string" || typeof payload.role !== "string") throw new Error("Invalid claims");
    req.auth = { userId: Number(payload.sub), email: payload.email, role: payload.role as Role };
    next();
  } catch {
    res.status(401).json({ error: "Сессия недействительна или истекла" });
  }
});

app.use("/api", (req, res, next) => {
  if (!prisma) return next();
  const allowed = req.path === "/health" || req.path === "/auth/login" || req.path === "/auth/me" || req.path === "/auth/users" ||
    /^\/(categories|warehouses|products|partners)(\/\d+)?$/.test(req.path) ||
    ["/purchases", "/sales", "/stock", "/movements", "/transfers", "/inventory-counts", "/finances", "/dashboard", "/reports"].includes(req.path) ||
    /^\/(purchases|sales)\/\d+(\/receive|\/payments|\/complete)$/.test(req.path);
  if (!allowed) {
    res.status(404).json({ error: "Маршрут не найден" });
    return;
  }
  next();
});

app.get("/api/auth/me", (req: AuthRequest, res) => {
  res.json({ userId: req.auth?.userId, email: req.auth?.email, role: req.auth?.role });
});

function allowRoles(...roles: Role[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ error: "Недостаточно прав для этой операции" });
      return;
    }
    next();
  };
}

const createUserSchema = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(200),
  role: z.enum(["admin", "director", "accountant", "manager", "storekeeper"])
});

const categorySchema = z.object({ name: z.string().trim().min(2).max(80) });
const productSchema = z.object({
  sku: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  unit: z.string().trim().min(1).max(16).default("шт."),
  purchase_price: z.number().finite().min(0),
  sale_price: z.number().finite().min(0),
  min_stock: z.number().int().min(0).default(0)
});
const warehouseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  responsible: z.string().trim().min(2).max(100)
});
const partnerSchema = z.object({
  type: z.enum(["client", "supplier"]),
  name: z.string().trim().min(2).max(160),
  inn: z.string().trim().max(12).optional().default(""),
  phone: z.string().trim().max(32).optional().default(""),
  email: z.union([z.string().email().max(254), z.literal("")]).optional().default("")
});

function productToApi(product: { id: number; sku: string; name: string; category: string; unit: string; purchasePrice: number; salePrice: number; minStock: number; active: boolean; stock?: Array<{ quantity: number }> }) {
  return {
    id: product.id, sku: product.sku, name: product.name, category: product.category, unit: product.unit,
    purchase_price: product.purchasePrice, sale_price: product.salePrice, min_stock: product.minStock,
    active: Number(product.active), ...(product.stock ? { stock: product.stock.reduce((sum, row) => sum + row.quantity, 0) } : {})
  };
}

function handleWriteError(error: unknown, next: NextFunction, res: Response) {
  if (error && typeof error === "object" && "code" in error) {
    const code = error.code;
    if (code === "P2002" || code === "P2003" || code === "P2034") {
      res.status(409).json({ error: code === "P2002" ? "Запись с таким значением уже существует" : code === "P2003" ? "Запись используется в документах и не может быть удалена" : "Параллельная операция изменила остатки; повторите запрос" });
      return;
    }
  }
  if (error instanceof Error && (error.message.includes("UNIQUE constraint failed") || error.message.includes("FOREIGN KEY constraint failed"))) {
    res.status(error.message.includes("UNIQUE") ? 409 : 409).json({ error: error.message.includes("UNIQUE") ? "Запись с таким значением уже существует" : "Запись используется в документах и не может быть удалена" });
    return;
  }
  next(error);
}

app.get("/api/categories", allowRoles("admin", "director", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try { res.json(await prisma.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })); }
    catch (error) { next(error); }
    return;
  }
  res.json(db.prepare("SELECT id, name FROM categories ORDER BY name").all());
});

app.post("/api/categories", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const { name } = categorySchema.parse(req.body);
    if (prisma) {
      const row = await prisma.category.create({ data: { name } });
      res.status(201).json(row);
      return;
    }
    const result = db.prepare("INSERT INTO categories (name) VALUES (?)").run(name);
    res.status(201).json({ id: Number(result.lastInsertRowid), name });
  } catch (error) { handleWriteError(error, next, res); }
});

app.patch("/api/categories/:id", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const { name } = categorySchema.parse(req.body);
    const categoryId = Number(req.params.id);
    if (prisma) {
      const result = await prisma.$transaction(async (tx) => {
        const category = await tx.category.findUnique({ where: { id: categoryId } });
        if (!category) throw new ApiError(404, "Категория не найдена");
        const updated = await tx.category.updateMany({ where: { id: categoryId }, data: { name } });
        if (!updated.count) throw new ApiError(404, "Категория не найдена");
        await tx.product.updateMany({ where: { category: { equals: category.name, mode: "insensitive" } }, data: { category: name } });
        return { id: categoryId, name };
      });
      res.json(result);
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const category = db.prepare("SELECT name FROM categories WHERE id = ?").get(categoryId) as { name: string } | undefined;
      if (!category) { db.exec("ROLLBACK"); res.status(404).json({ error: "Категория не найдена" }); return; }
      db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(name, categoryId);
      db.prepare("UPDATE products SET category = ? WHERE category = ? COLLATE NOCASE").run(name, category.name);
      db.exec("COMMIT");
      res.json({ id: categoryId, name });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) { handleWriteError(error, next, res); }
});

app.delete("/api/categories/:id", allowRoles("admin"), async (req, res, next) => {
  if (prisma) {
    try {
      const categoryId = Number(req.params.id);
      const category = await prisma.category.findUnique({ where: { id: categoryId } });
      if (!category) { res.status(404).json({ error: "Категория не найдена" }); return; }
      const productsUsingCategory = await prisma.product.count({ where: { active: true, category: { equals: category.name, mode: "insensitive" } } });
      if (productsUsingCategory) { res.status(409).json({ error: "Нельзя удалить категорию, пока в ней есть товары" }); return; }
      const result = await prisma.category.deleteMany({ where: { id: categoryId } });
      if (!result.count) { res.status(404).json({ error: "Категория не найдена" }); return; }
      res.status(204).end();
    } catch (error) { next(error); }
    return;
  }
  const categoryId = Number(req.params.id);
  const category = db.prepare("SELECT name FROM categories WHERE id = ?").get(categoryId) as { name: string } | undefined;
  if (!category) { res.status(404).json({ error: "Категория не найдена" }); return; }
  const productsUsingCategory = db.prepare("SELECT COUNT(*) AS count FROM products WHERE active = 1 AND category = ? COLLATE NOCASE").get(category.name) as { count: number };
  if (productsUsingCategory.count) { res.status(409).json({ error: "Нельзя удалить категорию, пока в ней есть товары" }); return; }
  const result = db.prepare("DELETE FROM categories WHERE id = ?").run(categoryId);
  if (!result.changes) { res.status(404).json({ error: "Категория не найдена" }); return; }
  res.status(204).end();
});

app.get("/api/warehouses", allowRoles("admin", "director", "accountant", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try { res.json(await prisma.warehouse.findMany({ orderBy: { name: "asc" } })); }
    catch (error) { next(error); }
    return;
  }
  res.json(db.prepare("SELECT id, name, address, responsible FROM warehouses ORDER BY name").all());
});

app.post("/api/warehouses", allowRoles("admin", "director", "storekeeper"), async (req, res, next) => {
  try {
    const input = warehouseSchema.parse(req.body);
    if (prisma) {
      const row = await prisma.warehouse.create({ data: input });
      res.status(201).json(row);
      return;
    }
    const result = db.prepare("INSERT INTO warehouses (name, address, responsible) VALUES (?, ?, ?)").run(input.name, input.address, input.responsible);
    res.status(201).json({ id: Number(result.lastInsertRowid), ...input });
  } catch (error) { handleWriteError(error, next, res); }
});

app.patch("/api/warehouses/:id", allowRoles("admin", "director", "storekeeper"), async (req, res, next) => {
  try {
    const input = warehouseSchema.parse(req.body);
    if (prisma) {
      const result = await prisma.warehouse.updateMany({ where: { id: Number(req.params.id) }, data: input });
      if (!result.count) { res.status(404).json({ error: "Склад не найден" }); return; }
      res.json({ id: Number(req.params.id), ...input });
      return;
    }
    const result = db.prepare("UPDATE warehouses SET name = ?, address = ?, responsible = ? WHERE id = ?")
      .run(input.name, input.address, input.responsible, Number(req.params.id));
    if (!result.changes) { res.status(404).json({ error: "Склад не найден" }); return; }
    res.json({ id: Number(req.params.id), ...input });
  } catch (error) { handleWriteError(error, next, res); }
});

app.delete("/api/warehouses/:id", allowRoles("admin"), async (req, res, next) => {
  try {
    if (prisma) {
      const result = await prisma.warehouse.deleteMany({ where: { id: Number(req.params.id) } });
      if (!result.count) { res.status(404).json({ error: "Склад не найден" }); return; }
      res.status(204).end();
      return;
    }
    const result = db.prepare("DELETE FROM warehouses WHERE id = ?").run(Number(req.params.id));
    if (!result.changes) { res.status(404).json({ error: "Склад не найден" }); return; }
    res.status(204).end();
  } catch (error) { handleWriteError(error, next, res); }
});

app.post("/api/products", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const input = productSchema.parse(req.body);
    if (prisma) {
      const category = await prisma.category.findFirst({ where: { name: { equals: input.category, mode: "insensitive" } } });
      if (!category) { res.status(400).json({ error: "Сначала создайте категорию товара" }); return; }
      const row = await prisma.product.create({ data: {
        sku: input.sku, name: input.name, category: input.category, unit: input.unit,
        purchasePrice: input.purchase_price, salePrice: input.sale_price, minStock: input.min_stock
      } });
      res.status(201).json(productToApi(row));
      return;
    }
    const category = db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(input.category);
    if (!category) { res.status(400).json({ error: "Сначала создайте категорию товара" }); return; }
    const result = db.prepare(`INSERT INTO products (sku, name, category, unit, purchase_price, sale_price, min_stock)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(input.sku, input.name, input.category, input.unit, input.purchase_price, input.sale_price, input.min_stock);
    res.status(201).json({ id: Number(result.lastInsertRowid), ...input, stock: 0, active: 1 });
  } catch (error) { handleWriteError(error, next, res); }
});

app.patch("/api/products/:id", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const input = productSchema.partial().parse(req.body);
    if (!Object.keys(input).length) { res.status(400).json({ error: "Передайте хотя бы одно поле" }); return; }
    if (prisma) {
      if (input.category && !await prisma.category.findFirst({ where: { name: { equals: input.category, mode: "insensitive" } } })) {
        res.status(400).json({ error: "Категория не найдена" }); return;
      }
      const id = Number(req.params.id);
      const result = await prisma.product.updateMany({ where: { id, active: true }, data: {
        sku: input.sku, name: input.name, category: input.category, unit: input.unit,
        purchasePrice: input.purchase_price, salePrice: input.sale_price, minStock: input.min_stock
      } });
      if (!result.count) { res.status(404).json({ error: "Товар не найден" }); return; }
      const row = await prisma.product.findUnique({ where: { id } });
      if (!row) { res.status(404).json({ error: "Товар не найден" }); return; }
      res.json(productToApi(row));
      return;
    }
    if (input.category && !db.prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(input.category)) {
      res.status(400).json({ error: "Категория не найдена" }); return;
    }
    const fields = Object.keys(input) as Array<keyof typeof input>;
    const result = db.prepare(`UPDATE products SET ${fields.map((field) => `${field} = ?`).join(", ")} WHERE id = ? AND active = 1`)
      .run(...fields.map((field) => input[field] ?? null), Number(req.params.id));
    if (!result.changes) { res.status(404).json({ error: "Товар не найден" }); return; }
    res.json(db.prepare("SELECT * FROM products WHERE id = ?").get(Number(req.params.id)));
  } catch (error) { handleWriteError(error, next, res); }
});

app.delete("/api/products/:id", allowRoles("admin", "director"), async (req, res, next) => {
  if (prisma) {
    try {
      const result = await prisma.product.updateMany({ where: { id: Number(req.params.id), active: true }, data: { active: false } });
      if (!result.count) { res.status(404).json({ error: "Товар не найден" }); return; }
      res.status(204).end();
    } catch (error) { next(error); }
    return;
  }
  const result = db.prepare("UPDATE products SET active = 0 WHERE id = ? AND active = 1").run(Number(req.params.id));
  if (!result.changes) { res.status(404).json({ error: "Товар не найден" }); return; }
  res.status(204).end();
});

app.post("/api/partners", allowRoles("admin", "director", "manager", "accountant"), async (req, res, next) => {
  try {
    const input = partnerSchema.parse(req.body);
    if (prisma) {
      const row = await prisma.partner.create({ data: input });
      res.status(201).json(row);
      return;
    }
    const result = db.prepare("INSERT INTO partners (type, name, inn, phone, email) VALUES (?, ?, ?, ?, ?)")
      .run(input.type, input.name, input.inn, input.phone, input.email);
    res.status(201).json({ id: Number(result.lastInsertRowid), ...input });
  } catch (error) { handleWriteError(error, next, res); }
});

app.patch("/api/partners/:id", allowRoles("admin", "director", "manager", "accountant"), async (req, res, next) => {
  try {
    const input = partnerSchema.parse(req.body);
    if (prisma) {
      const result = await prisma.partner.updateMany({ where: { id: Number(req.params.id) }, data: input });
      if (!result.count) { res.status(404).json({ error: "Контрагент не найден" }); return; }
      res.json({ id: Number(req.params.id), ...input });
      return;
    }
    const result = db.prepare("UPDATE partners SET type = ?, name = ?, inn = ?, phone = ?, email = ? WHERE id = ?")
      .run(input.type, input.name, input.inn, input.phone, input.email, Number(req.params.id));
    if (!result.changes) { res.status(404).json({ error: "Контрагент не найден" }); return; }
    res.json({ id: Number(req.params.id), ...input });
  } catch (error) { handleWriteError(error, next, res); }
});

app.delete("/api/partners/:id", allowRoles("admin", "director"), async (req, res, next) => {
  try {
    if (prisma) {
      const result = await prisma.partner.deleteMany({ where: { id: Number(req.params.id) } });
      if (!result.count) { res.status(404).json({ error: "Контрагент не найден" }); return; }
      res.status(204).end();
      return;
    }
    const result = db.prepare("DELETE FROM partners WHERE id = ?").run(Number(req.params.id));
    if (!result.changes) { res.status(404).json({ error: "Контрагент не найден" }); return; }
    res.status(204).end();
  } catch (error) { handleWriteError(error, next, res); }
});

app.post("/api/auth/users", allowRoles("admin"), async (req, res, next) => {
  try {
    const input = createUserSchema.parse(req.body);
    const passwordHash = await hash(input.password, 12);
    const email = input.email.trim().toLowerCase();
    if (prisma) {
      const user = await prisma.user.create({ data: { email, name: input.name, passwordHash, role: input.role } });
      res.status(201).json({ id: user.id, email: user.email, name: user.name, role: user.role });
      return;
    }
    const result = db.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)")
      .run(email, input.name, passwordHash, input.role);
    res.status(201).json({ id: Number(result.lastInsertRowid), email, name: input.name, role: input.role });
  } catch (error) {
    if (error instanceof Error && (error.message.includes("UNIQUE constraint failed") || ("code" in error && error.code === "P2002"))) {
      res.status(409).json({ error: "Пользователь с таким email уже существует" });
      return;
    }
    next(error);
  }
});

app.get("/api/auth/users", allowRoles("admin"), async (_req, res, next) => {
  try {
    if (prisma) {
      const users = await prisma.user.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, email: true, name: true, role: true, active: true, createdAt: true }
      });
      res.json(users);
      return;
    }
    const users = db.prepare("SELECT id, email, name, role, active, created_at AS createdAt FROM users ORDER BY name, id")
      .all() as Array<{ id: number; email: string; name: string; role: Role; active: number; createdAt: string }>;
    res.json(users.map((user) => ({ ...user, active: user.active === 1 })));
  } catch (error) { next(error); }
});

app.get("/api/dashboard", allowRoles("admin", "director", "accountant", "manager"), (_req, res) => {
  if (prisma) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    void Promise.all([
      prisma.financeOperation.aggregate({ where: { type: "income", createdAt: { gte: monthStart } }, _sum: { amount: true } }),
      prisma.financeOperation.aggregate({ where: { type: "expense", createdAt: { gte: monthStart } }, _sum: { amount: true } }),
      prisma.product.findMany({ where: { active: true }, include: { stock: true } }),
      prisma.sale.findMany({ where: { status: "completed", createdAt: { gte: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000) } }, select: { total: true, createdAt: true } })
    ]).then(([income, expense, products, sales]) => {
      const revenue = income._sum.amount ?? 0;
      const expenses = expense._sum.amount ?? 0;
      const stockValue = products.reduce((sum, product) => sum + product.stock.reduce((total, row) => total + row.quantity, 0) * product.purchasePrice, 0);
      const lowStock = products.filter((product) => product.stock.reduce((total, row) => total + row.quantity, 0) <= product.minStock).length;
      const byDay = new Map<string, number>();
      const dayLabel = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", timeZone: "UTC" });
      for (let ago = 6; ago >= 0; ago--) {
        const date = new Date(Date.now() - ago * 24 * 60 * 60 * 1000);
        byDay.set(date.toISOString().slice(0, 10), 0);
      }
      for (const sale of sales) {
        const key = sale.createdAt.toISOString().slice(0, 10);
        if (byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + sale.total);
      }
      res.json({ metrics: { revenue, profit: revenue - expenses, stockValue, lowStock }, salesByDay: [...byDay].map(([day, value]) => ({ day: dayLabel.format(new Date(`${day}T00:00:00.000Z`)), value })) });
    }).catch(() => res.status(503).json({ error: "Не удалось получить данные PostgreSQL" }));
    return;
  }
  const revenue = db.prepare("SELECT COALESCE(SUM(amount), 0) AS value FROM finance_operations WHERE type = 'income' AND date(created_at) >= date('now', 'start of month')").get() as { value: number };
  const expenses = db.prepare("SELECT COALESCE(SUM(amount), 0) AS value FROM finance_operations WHERE type = 'expense' AND date(created_at) >= date('now', 'start of month')").get() as { value: number };
  const stockValue = db.prepare(`
    SELECT COALESCE(SUM(s.quantity * p.purchase_price), 0) AS value
    FROM stock s JOIN products p ON p.id = s.product_id
  `).get() as { value: number };
  const lowStock = db.prepare(`
    SELECT COUNT(*) AS value FROM (
      SELECT p.id FROM products p LEFT JOIN stock s ON s.product_id = p.id
      GROUP BY p.id HAVING COALESCE(SUM(s.quantity), 0) <= p.min_stock
    )
  `).get() as { value: number };
  const byDay = new Map<string, number>();
  for (let ago = 6; ago >= 0; ago--) {
    const date = new Date();
    date.setDate(date.getDate() - ago);
    byDay.set(date.toISOString().slice(0, 10), 0);
  }
  const salesByDay = db.prepare(`SELECT date(created_at) AS day, COALESCE(SUM(total), 0) AS value
    FROM sales WHERE status = 'completed' AND date(created_at) >= date('now', '-6 days') GROUP BY date(created_at)`).all() as Array<{ day: string; value: number }>;
  for (const sale of salesByDay) if (byDay.has(sale.day)) byDay.set(sale.day, sale.value);
  const dayLabel = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", timeZone: "UTC" });

  res.json({
    metrics: {
      revenue: revenue.value,
      profit: revenue.value - expenses.value,
      stockValue: stockValue.value,
      lowStock: lowStock.value
    },
    salesByDay: [...byDay].map(([day, value]) => ({ day: dayLabel.format(new Date(`${day}T00:00:00.000Z`)), value }))
  });
});

const isCalendarDate = (value?: string) => !value || (
  !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
  new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
);

const reportsPeriodSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
}).refine(({ from, to }) => isCalendarDate(from) && isCalendarDate(to) && (!from || !to || from <= to), {
  message: "Укажите существующие даты, начало периода не может быть позже его окончания"
});

app.get("/api/reports", allowRoles("admin", "director", "accountant", "manager"), async (req, res, next) => {
  const parsedPeriod = reportsPeriodSchema.safeParse(req.query);
  if (!parsedPeriod.success) {
    res.status(400).json({ error: "Укажите корректный период в формате ГГГГ-ММ-ДД" });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const from = parsedPeriod.data.from ?? `${today.slice(0, 7)}-01`;
  const to = parsedPeriod.data.to ?? today;

  if (prisma) {
    try {
      const fromDate = new Date(`${from}T00:00:00.000Z`);
      const toDate = new Date(`${to}T23:59:59.999Z`);
      const [sales, products, warehouses] = await prisma.$transaction([
        prisma.sale.findMany({ where: { status: "completed", createdAt: { gte: fromDate, lte: toDate } }, include: { items: { include: { product: true } } } }),
        prisma.product.findMany({ where: { active: true }, include: { stock: { include: { warehouse: true } } }, orderBy: { name: "asc" } }),
        prisma.warehouse.findMany({ orderBy: { name: "asc" } })
      ]);
      const revenue = sales.reduce((sum, sale) => sum + sale.total, 0);
      const received = sales.reduce((sum, sale) => sum + sale.paidAmount, 0);
      const byDay = new Map<string, { revenue: number; received: number; salesCount: number }>();
      const popular = new Map<number, { product: (typeof products)[number]; quantity: number; revenue: number; sales: Set<number> }>();
      for (const sale of sales) {
        const day = sale.createdAt.toISOString().slice(0, 10);
        const row = byDay.get(day) ?? { revenue: 0, received: 0, salesCount: 0 };
        row.revenue += sale.total; row.received += sale.paidAmount; row.salesCount++; byDay.set(day, row);
        for (const item of sale.items) {
          const current = popular.get(item.productId) ?? { product: products.find((candidate) => candidate.id === item.productId)!, quantity: 0, revenue: 0, sales: new Set<number>() };
          if (!current.product) continue;
          current.quantity += item.quantity;
          current.revenue += item.quantity * item.price * (1 - item.discount / 100);
          current.sales.add(sale.id);
          popular.set(item.productId, current);
        }
      }
      const productStock = products.map((product) => ({
        product, total: product.stock.reduce((sum, row) => sum + row.quantity, 0)
      }));
      const stock = productStock.flatMap(({ product, total }) => warehouses.map((warehouse) => {
        const row = product.stock.find((balance) => balance.warehouseId === warehouse.id);
        return { productId: product.id, sku: product.sku, name: product.name, category: product.category,
          warehouseId: warehouse.id, warehouse: warehouse.name, quantity: row?.quantity ?? 0, minStock: product.minStock,
          purchasePrice: product.purchasePrice, totalQuantity: total, lowStock: total <= product.minStock };
      }));
      const stockUnits = productStock.reduce((sum, row) => sum + row.total, 0);
      const stockSummary = { units: stockUnits, purchaseValue: productStock.reduce((sum, row) => sum + row.total * row.product.purchasePrice, 0),
        lowStockCount: productStock.filter((row) => row.total <= row.product.minStock).length, productCount: products.length };
      const stockByWarehouse = warehouses.map((warehouse) => {
        const rows = products.flatMap((product) => product.stock.filter((balance) => balance.warehouseId === warehouse.id).map((balance) => ({ product, balance })));
        return { warehouseId: warehouse.id, warehouse: warehouse.name, productCount: new Set(rows.map((row) => row.product.id)).size,
          units: rows.reduce((sum, row) => sum + row.balance.quantity, 0), purchaseValue: rows.reduce((sum, row) => sum + row.balance.quantity * row.product.purchasePrice, 0) };
      });
      const popularProducts = [...popular.values()].filter((row) => row.product).sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.product.name.localeCompare(b.product.name)).slice(0, 10)
        .map((row) => ({ productId: row.product.id, sku: row.product.sku, name: row.product.name, quantitySold: row.quantity, revenue: Math.round(row.revenue * 100) / 100, salesCount: row.sales.size }));
      const revenueByDay = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, row]) => ({ day, revenue: Math.round(row.revenue * 100) / 100, received: Math.round(row.received * 100) / 100, salesCount: row.salesCount }));
      res.json({ period: { from, to }, summary: { salesCount: sales.length, revenue, received, debt: Math.max(0, revenue - received), averageCheck: sales.length ? Math.round(revenue / sales.length * 100) / 100 : 0 }, revenueByDay, stockSummary, stockByWarehouse, stock, popularProducts });
    } catch (error) { next(error); }
    return;
  }

  const summary = db.prepare(`SELECT COUNT(*) AS salesCount,
      COALESCE(SUM(s.total), 0) AS revenue,
      COALESCE(SUM(s.paid_amount), 0) AS received,
      COALESCE(SUM(MAX(s.total - s.paid_amount, 0)), 0) AS debt
    FROM sales s WHERE s.status = 'completed' AND date(s.created_at) BETWEEN date(?) AND date(?)`)
    .get(from, to) as { salesCount: number; revenue: number; received: number; debt: number };

  const revenueByDay = db.prepare(`SELECT date(s.created_at) AS day,
      ROUND(SUM(s.total), 2) AS revenue, ROUND(SUM(s.paid_amount), 2) AS received,
      COUNT(*) AS salesCount
    FROM sales s WHERE s.status = 'completed' AND date(s.created_at) BETWEEN date(?) AND date(?)
    GROUP BY date(s.created_at) ORDER BY day`)
    .all(from, to) as Array<{ day: string; revenue: number; received: number; salesCount: number }>;

  const stock = db.prepare(`SELECT p.id AS productId, p.sku, p.name, p.category,
      s.warehouse_id AS warehouseId, w.name AS warehouse, COALESCE(s.quantity, 0) AS quantity,
      p.min_stock AS minStock, p.purchase_price AS purchasePrice,
      COALESCE(total.totalQuantity, 0) AS totalQuantity,
      COALESCE(total.totalQuantity, 0) <= p.min_stock AS lowStock
    FROM products p CROSS JOIN warehouses w
    LEFT JOIN stock s ON s.product_id = p.id AND s.warehouse_id = w.id
    LEFT JOIN (SELECT product_id, SUM(quantity) AS totalQuantity FROM stock GROUP BY product_id) total
      ON total.product_id = p.id
    WHERE p.active = 1 ORDER BY p.name, w.name`).all() as Array<{
      productId: number; sku: string; name: string; category: string; warehouseId: number;
      warehouse: string; quantity: number; minStock: number; purchasePrice: number;
      totalQuantity: number; lowStock: number;
    }>;

  const stockSummary = db.prepare(`SELECT COALESCE(SUM(s.quantity), 0) AS units,
      ROUND(COALESCE(SUM(s.quantity * p.purchase_price), 0), 2) AS purchaseValue,
      COUNT(DISTINCT CASE WHEN COALESCE(totals.totalQuantity, 0) <= p.min_stock THEN p.id END) AS lowStockCount,
      COUNT(DISTINCT p.id) AS productCount
    FROM products p LEFT JOIN stock s ON s.product_id = p.id
    LEFT JOIN (SELECT product_id, SUM(quantity) AS totalQuantity FROM stock GROUP BY product_id) totals
      ON totals.product_id = p.id WHERE p.active = 1`).get() as {
        units: number; purchaseValue: number; lowStockCount: number; productCount: number;
      };

  const stockByWarehouse = db.prepare(`SELECT w.id AS warehouseId, w.name AS warehouse,
      COUNT(DISTINCT p.id) AS productCount, COALESCE(SUM(s.quantity), 0) AS units,
      ROUND(COALESCE(SUM(s.quantity * p.purchase_price), 0), 2) AS purchaseValue
    FROM warehouses w LEFT JOIN stock s ON s.warehouse_id = w.id
    LEFT JOIN products p ON p.id = s.product_id AND p.active = 1
    GROUP BY w.id ORDER BY w.name`).all();

  const popularProducts = db.prepare(`SELECT p.id AS productId, p.sku, p.name,
      SUM(si.quantity) AS quantitySold,
      ROUND(SUM(si.quantity * si.price * (1 - si.discount / 100.0)), 2) AS revenue,
      COUNT(DISTINCT si.sale_id) AS salesCount
    FROM sale_items si JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    WHERE s.status = 'completed' AND date(s.created_at) BETWEEN date(?) AND date(?)
    GROUP BY p.id ORDER BY quantitySold DESC, revenue DESC, p.name LIMIT 10`)
    .all(from, to);

  res.json({
    period: { from, to },
    summary: {
      salesCount: summary.salesCount,
      revenue: summary.revenue,
      received: summary.received,
      debt: summary.debt,
      averageCheck: summary.salesCount ? Math.round((summary.revenue / summary.salesCount) * 100) / 100 : 0
    },
    revenueByDay,
    stockSummary,
    stockByWarehouse,
    stock,
    popularProducts
  });
});

app.get("/api/products", allowRoles("admin", "director", "accountant", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try {
      const rows = await prisma.product.findMany({ where: { active: true }, include: { stock: { select: { quantity: true } } }, orderBy: { name: "asc" } });
      res.json(rows.map(productToApi));
    } catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`
    SELECT p.*, COALESCE(SUM(s.quantity), 0) AS stock
    FROM products p LEFT JOIN stock s ON s.product_id = p.id
    WHERE p.active = 1
    GROUP BY p.id ORDER BY p.name
  `).all();
  res.json(rows);
});

app.get("/api/stock", allowRoles("admin", "director", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try {
      const rows = await prisma.stock.findMany({ include: { product: true, warehouse: true }, orderBy: [{ product: { name: "asc" } }, { warehouse: { name: "asc" } }] });
      res.json(rows.map((row) => ({ productId: row.productId, sku: row.product.sku, name: row.product.name, category: row.product.category,
        warehouseId: row.warehouseId, warehouse: row.warehouse.name, quantity: row.quantity, minStock: row.product.minStock, purchasePrice: row.product.purchasePrice })));
    } catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`
    SELECT s.product_id AS productId, p.sku, p.name, p.category,
           s.warehouse_id AS warehouseId, w.name AS warehouse,
           s.quantity, p.min_stock AS minStock, p.purchase_price AS purchasePrice
    FROM stock s
    JOIN products p ON p.id = s.product_id
    JOIN warehouses w ON w.id = s.warehouse_id
    ORDER BY p.name, w.name
  `).all();
  res.json(rows);
});

app.get("/api/partners", allowRoles("admin", "director", "manager", "accountant"), async (req, res, next) => {
  const type = req.query.type;
  if (prisma) {
    try {
      const rows = await prisma.partner.findMany({ where: type === "client" || type === "supplier" ? { type } : undefined, orderBy: { name: "asc" } });
      res.json(rows);
    } catch (error) { next(error); }
    return;
  }
  const rows = type === "client" || type === "supplier"
    ? db.prepare("SELECT * FROM partners WHERE type = ? ORDER BY name").all(type)
    : db.prepare("SELECT * FROM partners ORDER BY name").all();
  res.json(rows);
});

app.get("/api/movements", allowRoles("admin", "director", "manager", "storekeeper"), async (req, res, next) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  if (prisma) {
    try {
      const where: Record<string, unknown> = {};
      if (["receipt", "sale", "transfer", "inventory"].includes(String(req.query.type))) where.type = String(req.query.type);
      for (const field of ["productId", "warehouseId"] as const) if (req.query[field] !== undefined) {
        const id = Number(req.query[field]);
        if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: `Некорректный параметр ${field}` }); return; }
        where[field] = id;
      }
      const dateFilter: { gte?: Date; lte?: Date } = {};
      for (const field of ["from", "to"] as const) if (req.query[field] !== undefined) {
        const day = String(req.query[field]);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) { res.status(400).json({ error: `Параметр ${field} должен иметь формат ГГГГ-ММ-ДД` }); return; }
        dateFilter[field === "from" ? "gte" : "lte"] = new Date(`${day}T${field === "from" ? "00:00:00.000" : "23:59:59.999"}Z`);
      }
      if (Object.keys(dateFilter).length) where.createdAt = dateFilter;
      const [total, rows] = await prisma.$transaction([
        prisma.movement.count({ where }),
        prisma.movement.findMany({ where, include: { product: { select: { name: true } }, warehouse: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit })
      ]);
      res.json({ items: rows.map((row) => ({ id: row.id, type: row.type, product: row.product.name, warehouse: row.warehouse.name, quantity: row.quantity, document: row.document, createdAt: row.createdAt })), total, limit, offset });
    } catch (error) { next(error); }
    return;
  }
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (["receipt", "sale", "transfer", "inventory"].includes(String(req.query.type))) {
    conditions.push("m.type = ?"); params.push(String(req.query.type));
  }
  for (const field of ["productId", "warehouseId"] as const) {
    if (req.query[field] !== undefined) {
      const id = Number(req.query[field]);
      if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: `Некорректный параметр ${field}` }); return; }
      conditions.push(field === "productId" ? "m.product_id = ?" : "m.warehouse_id = ?"); params.push(id);
    }
  }
  for (const field of ["from", "to"] as const) {
    if (req.query[field] !== undefined) {
      const day = String(req.query[field]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
        res.status(400).json({ error: `Параметр ${field} должен иметь формат ГГГГ-ММ-ДД` }); return;
      }
      conditions.push(field === "from" ? "date(m.created_at) >= date(?)" : "date(m.created_at) <= date(?)"); params.push(day);
    }
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS count FROM movements m ${where}`).get(...params) as { count: number };
  const rows = db.prepare(`
    SELECT m.id, m.type, p.name AS product, w.name AS warehouse,
           m.quantity, m.document, m.created_at AS createdAt
    FROM movements m
    JOIN products p ON p.id = m.product_id
    JOIN warehouses w ON w.id = m.warehouse_id
    ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  res.json({ items: rows, total: total.count, limit, offset });
});

const stockDocumentItemsSchema = z.array(z.object({
  productId: z.number().int().positive(),
  quantity: z.number().int().positive().max(1_000_000)
})).min(1).max(200);

const transferSchema = z.object({
  sourceWarehouseId: z.number().int().positive(),
  destinationWarehouseId: z.number().int().positive(),
  items: stockDocumentItemsSchema
}).refine((input) => input.sourceWarehouseId !== input.destinationWarehouseId, {
  message: "Склады отправления и назначения должны различаться"
});

app.get("/api/transfers", allowRoles("admin", "director", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try {
      const transfers = await prisma.stockTransfer.findMany({ include: { sourceWarehouse: true, destinationWarehouse: true, items: { include: { product: true } } }, orderBy: { createdAt: "desc" } });
      res.json(transfers.map((transfer) => ({
        id: transfer.id, number: transfer.number, sourceWarehouseId: transfer.sourceWarehouseId,
        sourceWarehouse: transfer.sourceWarehouse.name, destinationWarehouseId: transfer.destinationWarehouseId,
        destinationWarehouse: transfer.destinationWarehouse.name, status: transfer.status, createdAt: transfer.createdAt,
        items: transfer.items.map((item) => ({ productId: item.productId, product: item.product.name, quantity: item.quantity }))
      })));
    } catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`SELECT t.id, t.number, t.source_warehouse_id AS sourceWarehouseId,
      source.name AS sourceWarehouse, t.destination_warehouse_id AS destinationWarehouseId,
      destination.name AS destinationWarehouse, t.status, t.created_at AS createdAt,
      i.product_id AS productId, p.name AS product, i.quantity
    FROM stock_transfers t
    JOIN warehouses source ON source.id = t.source_warehouse_id
    JOIN warehouses destination ON destination.id = t.destination_warehouse_id
    JOIN stock_transfer_items i ON i.transfer_id = t.id
    JOIN products p ON p.id = i.product_id
    ORDER BY t.created_at DESC, t.id DESC`).all() as Array<Record<string, unknown> & { id: number }>;
  const grouped = new Map<number, Record<string, unknown> & { items: Array<Record<string, unknown>> }>();
  for (const row of rows) {
    let transfer = grouped.get(row.id);
    if (!transfer) {
      transfer = { id: row.id, number: row.number, sourceWarehouseId: row.sourceWarehouseId,
        sourceWarehouse: row.sourceWarehouse, destinationWarehouseId: row.destinationWarehouseId,
        destinationWarehouse: row.destinationWarehouse, status: row.status, createdAt: row.createdAt, items: [] };
      grouped.set(row.id, transfer);
    }
    transfer.items.push({ productId: row.productId, product: row.product, quantity: row.quantity });
  }
  res.json([...grouped.values()]);
});

app.post("/api/transfers", allowRoles("admin", "director", "storekeeper"), async (req, res, next) => {
  try {
    const input = transferSchema.parse(req.body);
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
      res.status(400).json({ error: "Товар в перемещении указан более одного раза" }); return;
    }
    if (prisma) {
      const number = `ПМ-${String(Date.now()).slice(-8)}`;
      const result = await prisma.$transaction(async (tx) => {
        const [source, destination] = await Promise.all([
          tx.warehouse.findUnique({ where: { id: input.sourceWarehouseId } }),
          tx.warehouse.findUnique({ where: { id: input.destinationWarehouseId } })
        ]);
        if (!source || !destination) throw new ApiError(400, "Укажите существующие склады");
        const items: Array<{ productId: number; product: string; quantity: number }> = [];
        for (const item of input.items) {
          const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
          if (!product) throw new ApiError(400, `Товар #${item.productId} не найден или архивирован`);
          const changed = await tx.stock.updateMany({
            where: { productId: item.productId, warehouseId: input.sourceWarehouseId, quantity: { gte: item.quantity } },
            data: { quantity: { decrement: item.quantity } }
          });
          if (!changed.count) {
            const balance = await tx.stock.findUnique({ where: { productId_warehouseId: { productId: item.productId, warehouseId: input.sourceWarehouseId } } });
            throw new ApiError(409, `Недостаточно товара «${product.name}» на складе отправления: доступно ${balance?.quantity ?? 0}`);
          }
          await tx.stock.upsert({
            where: { productId_warehouseId: { productId: item.productId, warehouseId: input.destinationWarehouseId } },
            create: { productId: item.productId, warehouseId: input.destinationWarehouseId, quantity: item.quantity },
            update: { quantity: { increment: item.quantity } }
          });
          items.push({ ...item, product: product.name });
        }
        const transfer = await tx.stockTransfer.create({ data: {
          number, sourceWarehouseId: input.sourceWarehouseId, destinationWarehouseId: input.destinationWarehouseId,
          items: { create: items.map(({ productId, quantity }) => ({ productId, quantity })) }
        } });
        for (const item of items) {
          await tx.movement.createMany({ data: [
            { type: "transfer", productId: item.productId, warehouseId: input.sourceWarehouseId, quantity: -item.quantity, document: number },
            { type: "transfer", productId: item.productId, warehouseId: input.destinationWarehouseId, quantity: item.quantity, document: number }
          ] });
        }
        return { id: transfer.id, number, sourceWarehouseId: input.sourceWarehouseId, destinationWarehouseId: input.destinationWarehouseId, status: "completed", items };
      });
      res.status(201).json(result);
      return;
    }
    const source = db.prepare("SELECT id FROM warehouses WHERE id = ?").get(input.sourceWarehouseId);
    const destination = db.prepare("SELECT id FROM warehouses WHERE id = ?").get(input.destinationWarehouseId);
    if (!source || !destination) { res.status(400).json({ error: "Укажите существующие склады" }); return; }
    const items = input.items.map((item) => {
      const product = db.prepare("SELECT id, name FROM products WHERE id = ? AND active = 1").get(item.productId) as { id: number; name: string } | undefined;
      if (!product) throw new Error(`Товар #${item.productId} не найден или архивирован`);
      return { ...item, product: product.name };
    });
    const number = `ПМ-${String(Date.now()).slice(-8)}`;
    db.exec("BEGIN IMMEDIATE");
    try {
      const transfer = db.prepare("INSERT INTO stock_transfers (number, source_warehouse_id, destination_warehouse_id) VALUES (?, ?, ?)")
        .run(number, input.sourceWarehouseId, input.destinationWarehouseId);
      const transferId = Number(transfer.lastInsertRowid);
      const sourceBalance = db.prepare("SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?");
      for (const item of items) {
        const balance = sourceBalance.get(item.productId, input.sourceWarehouseId) as { quantity: number } | undefined;
        if (!balance || balance.quantity < item.quantity) throw new ApiError(409, `Недостаточно товара «${item.product}» на складе отправления: доступно ${balance?.quantity ?? 0}`);
      }
      const insertItem = db.prepare("INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES (?, ?, ?)");
      const reduce = db.prepare("UPDATE stock SET quantity = quantity - ? WHERE product_id = ? AND warehouse_id = ? AND quantity >= ?");
      const add = db.prepare(`INSERT INTO stock (product_id, warehouse_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT(product_id, warehouse_id) DO UPDATE SET quantity = quantity + excluded.quantity`);
      const movement = db.prepare("INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('transfer', ?, ?, ?, ?)");
      for (const item of items) {
        insertItem.run(transferId, item.productId, item.quantity);
        const reduced = reduce.run(item.quantity, item.productId, input.sourceWarehouseId, item.quantity);
        if (!reduced.changes) throw new ApiError(409, `Остаток товара «${item.product}» изменился, повторите перемещение`);
        add.run(item.productId, input.destinationWarehouseId, item.quantity);
        movement.run(item.productId, input.sourceWarehouseId, -item.quantity, number);
        movement.run(item.productId, input.destinationWarehouseId, item.quantity, number);
      }
      db.exec("COMMIT");
      res.status(201).json({ id: transferId, number, sourceWarehouseId: input.sourceWarehouseId,
        destinationWarehouseId: input.destinationWarehouseId, status: "completed", items });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Товар #")) { res.status(400).json({ error: error.message }); return; }
    if (error instanceof ApiError) { res.status(error.status).json({ error: error.message }); return; }
    handleWriteError(error, next, res);
  }
});

const inventoryCountSchema = z.object({
  warehouseId: z.number().int().positive(),
  items: z.array(z.object({ productId: z.number().int().positive(), countedQuantity: z.number().int().min(0).max(1_000_000) })).min(1).max(500)
});

app.get("/api/inventory-counts", allowRoles("admin", "director", "manager", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try {
      const counts = await prisma.inventoryCount.findMany({ include: { warehouse: true, items: { include: { product: true } } }, orderBy: { createdAt: "desc" } });
      res.json(counts.map((count) => ({
        id: count.id, number: count.number, warehouseId: count.warehouseId, warehouse: count.warehouse.name,
        status: count.status, createdAt: count.createdAt,
        items: count.items.map((item) => ({ productId: item.productId, product: item.product.name, expectedQuantity: item.expectedQuantity, countedQuantity: item.countedQuantity, difference: item.difference }))
      })));
    } catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`SELECT c.id, c.number, c.warehouse_id AS warehouseId, w.name AS warehouse,
      c.status, c.created_at AS createdAt, i.product_id AS productId, p.name AS product,
      i.expected_quantity AS expectedQuantity, i.counted_quantity AS countedQuantity, i.difference
    FROM inventory_counts c JOIN warehouses w ON w.id = c.warehouse_id
    JOIN inventory_count_items i ON i.inventory_count_id = c.id JOIN products p ON p.id = i.product_id
    ORDER BY c.created_at DESC, c.id DESC`).all() as Array<Record<string, unknown> & { id: number }>;
  const grouped = new Map<number, Record<string, unknown> & { items: Array<Record<string, unknown>> }>();
  for (const row of rows) {
    let count = grouped.get(row.id);
    if (!count) {
      count = { id: row.id, number: row.number, warehouseId: row.warehouseId, warehouse: row.warehouse,
        status: row.status, createdAt: row.createdAt, items: [] };
      grouped.set(row.id, count);
    }
    count.items.push({ productId: row.productId, product: row.product, expectedQuantity: row.expectedQuantity,
      countedQuantity: row.countedQuantity, difference: row.difference });
  }
  res.json([...grouped.values()]);
});

app.post("/api/inventory-counts", allowRoles("admin", "director", "storekeeper"), async (req, res, next) => {
  try {
    const input = inventoryCountSchema.parse(req.body);
    if (prisma) {
      if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
        res.status(400).json({ error: "Товар в инвентаризации указан более одного раза" }); return;
      }
      const number = `ИНВ-${String(Date.now()).slice(-8)}`;
      const result = await prisma.$transaction(async (tx) => {
        if (!await tx.warehouse.findUnique({ where: { id: input.warehouseId } })) throw new ApiError(400, "Склад не найден");
        const prepared: Array<{ productId: number; product: string; existed: boolean; expectedQuantity: number; countedQuantity: number; difference: number }> = [];
        for (const item of input.items) {
          const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
          if (!product) throw new ApiError(400, `Товар #${item.productId} не найден или архивирован`);
          const balance = await tx.stock.findUnique({ where: { productId_warehouseId: { productId: item.productId, warehouseId: input.warehouseId } } });
          const expectedQuantity = balance?.quantity ?? 0;
          const difference = item.countedQuantity - expectedQuantity;
          prepared.push({ productId: item.productId, product: product.name, existed: balance !== null, expectedQuantity, countedQuantity: item.countedQuantity, difference });
        }
        const count = await tx.inventoryCount.create({ data: {
          number, warehouseId: input.warehouseId,
          items: { create: prepared.map(({ productId, expectedQuantity, countedQuantity, difference }) => ({ productId, expectedQuantity, countedQuantity, difference })) }
        } });
        for (const item of prepared) {
          if (item.existed) {
            const changed = await tx.stock.updateMany({
              where: { productId: item.productId, warehouseId: input.warehouseId, quantity: item.expectedQuantity },
              data: { quantity: item.countedQuantity }
            });
            if (!changed.count) throw new ApiError(409, `Остаток товара «${item.product}» изменился во время инвентаризации; повторите её`);
          } else {
            await tx.stock.create({ data: { productId: item.productId, warehouseId: input.warehouseId, quantity: item.countedQuantity } });
          }
          if (item.difference !== 0) await tx.movement.create({ data: { type: "inventory", productId: item.productId, warehouseId: input.warehouseId, quantity: item.difference, document: number } });
        }
        return { id: count.id, number, warehouseId: input.warehouseId, status: "completed", items: prepared };
      });
      res.status(201).json(result);
      return;
    }
    if (!db.prepare("SELECT id FROM warehouses WHERE id = ?").get(input.warehouseId)) {
      res.status(400).json({ error: "Склад не найден" }); return;
    }
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
      res.status(400).json({ error: "Товар в инвентаризации указан более одного раза" }); return;
    }
    const prepared = input.items.map((item) => {
      const product = db.prepare("SELECT id, name FROM products WHERE id = ? AND active = 1").get(item.productId) as { id: number; name: string } | undefined;
      if (!product) throw new Error(`Товар #${item.productId} не найден или архивирован`);
      return { ...item, name: product.name };
    });
    const number = `ИНВ-${String(Date.now()).slice(-8)}`;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = db.prepare("INSERT INTO inventory_counts (number, warehouse_id) VALUES (?, ?)").run(number, input.warehouseId);
      const countId = Number(result.lastInsertRowid);
      const balanceQuery = db.prepare("SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?");
      const insertItem = db.prepare(`INSERT INTO inventory_count_items
        (inventory_count_id, product_id, expected_quantity, counted_quantity, difference) VALUES (?, ?, ?, ?, ?)`);
      const setStock = db.prepare(`INSERT INTO stock (product_id, warehouse_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT(product_id, warehouse_id) DO UPDATE SET quantity = excluded.quantity`);
      const movement = db.prepare("INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('inventory', ?, ?, ?, ?)");
      const resultItems = prepared.map((item) => {
        const row = balanceQuery.get(item.productId, input.warehouseId) as { quantity: number } | undefined;
        const expectedQuantity = row?.quantity ?? 0;
        const difference = item.countedQuantity - expectedQuantity;
        insertItem.run(countId, item.productId, expectedQuantity, item.countedQuantity, difference);
        setStock.run(item.productId, input.warehouseId, item.countedQuantity);
        if (difference !== 0) movement.run(item.productId, input.warehouseId, difference, number);
        return { productId: item.productId, product: item.name, expectedQuantity, countedQuantity: item.countedQuantity, difference };
      });
      db.exec("COMMIT");
      res.status(201).json({ id: countId, number, warehouseId: input.warehouseId, status: "completed", items: resultItems });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Товар #")) { res.status(400).json({ error: error.message }); return; }
    handleWriteError(error, next, res);
  }
});

const financeExpenseSchema = z.object({
  type: z.literal("expense").default("expense"),
  category: z.string().trim().min(2).max(80),
  amount: z.number().finite().positive(),
  description: z.string().trim().min(2).max(200),
  document: z.string().trim().max(100).optional().default("")
});

app.post("/api/finances", allowRoles("admin", "director", "accountant"), async (req, res, next) => {
  try {
    const input = financeExpenseSchema.parse(req.body);
    if (prisma) {
      const operation = await prisma.financeOperation.create({ data: input });
      res.status(201).json(operation);
      return;
    }
    const result = db.prepare(`INSERT INTO finance_operations (type, category, amount, description, document)
      VALUES ('expense', ?, ?, ?, ?)`).run(input.category, input.amount, input.description, input.document || null);
    res.status(201).json({ id: Number(result.lastInsertRowid), ...input, createdAt: new Date().toISOString().replace("T", " ").slice(0, 19) });
  } catch (error) { next(error); }
});

app.get("/api/finances", allowRoles("admin", "director", "accountant"), async (_req, res, next) => {
  if (prisma) {
    try { res.json(await prisma.financeOperation.findMany({ orderBy: { createdAt: "desc" }, take: 50 })); }
    catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`
    SELECT id, type, category, amount, description, document, created_at AS createdAt
    FROM finance_operations ORDER BY created_at DESC LIMIT 50
  `).all();
  res.json(rows);
});

const purchaseSchema = z.object({
  supplierId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  items: z.array(z.object({
    productId: z.number().int().positive(),
    quantity: z.number().int().positive().max(1_000_000),
    price: z.number().finite().min(0)
  })).min(1).max(200)
});

app.get("/api/purchases", allowRoles("admin", "director", "manager", "accountant", "storekeeper"), async (_req, res, next) => {
  if (prisma) {
    try {
      const purchases = await prisma.purchase.findMany({ include: { supplier: true, warehouse: true, items: { include: { product: true } } }, orderBy: { createdAt: "desc" } });
      res.json(purchases.map((purchase) => ({
        id: purchase.id, number: purchase.number, supplierId: purchase.supplierId, supplier: purchase.supplier.name,
        warehouseId: purchase.warehouseId, warehouse: purchase.warehouse.name, status: purchase.status,
        total: purchase.total, createdAt: purchase.createdAt, receivedAt: purchase.receivedAt,
        items: purchase.items.map((item) => ({ productId: item.productId, product: item.product.name, quantity: item.quantity, price: item.price }))
      })));
    } catch (error) { next(error); }
    return;
  }
  const purchases = db.prepare(`
    SELECT p.id, p.number, p.supplier_id AS supplierId, partner.name AS supplier,
           p.warehouse_id AS warehouseId, w.name AS warehouse, p.status, p.total,
           p.created_at AS createdAt, p.received_at AS receivedAt
    FROM purchases p
    JOIN partners partner ON partner.id = p.supplier_id
    JOIN warehouses w ON w.id = p.warehouse_id
    ORDER BY p.created_at DESC
  `).all() as Array<Record<string, unknown> & { id: number }>;
  const items = db.prepare(`
    SELECT pi.product_id AS productId, pr.name AS product, pi.quantity, pi.price
    FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id
    WHERE pi.purchase_id = ? ORDER BY pi.id
  `);
  res.json(purchases.map((purchase) => ({ ...purchase, items: items.all(purchase.id) })));
});

app.post("/api/purchases", allowRoles("admin", "director", "manager", "accountant"), async (req, res, next) => {
  try {
    const input = purchaseSchema.parse(req.body);
    if (prisma) {
      const supplier = await prisma.partner.findFirst({ where: { id: input.supplierId, type: "supplier" } });
      if (!supplier) { res.status(400).json({ error: "Выберите существующего поставщика" }); return; }
      if (!await prisma.warehouse.findUnique({ where: { id: input.warehouseId } })) { res.status(400).json({ error: "Склад не найден" }); return; }
      for (const item of input.items) if (!await prisma.product.findFirst({ where: { id: item.productId, active: true } })) {
        res.status(400).json({ error: `Товар #${item.productId} не найден или архивирован` }); return;
      }
      const total = input.items.reduce((sum, item) => sum + item.quantity * item.price, 0);
      const number = `ПТ-${String(Date.now()).slice(-8)}`;
      const purchase = await prisma.purchase.create({ data: {
        number, supplierId: input.supplierId, warehouseId: input.warehouseId, total,
        items: { create: input.items.map((item) => ({ productId: item.productId, quantity: item.quantity, price: item.price })) }
      } });
      res.status(201).json({ id: purchase.id, number, supplierId: input.supplierId, warehouseId: input.warehouseId, status: "draft", total, items: input.items });
      return;
    }
    const supplier = db.prepare("SELECT id FROM partners WHERE id = ? AND type = 'supplier'").get(input.supplierId);
    if (!supplier) { res.status(400).json({ error: "Выберите существующего поставщика" }); return; }
    const warehouse = db.prepare("SELECT id FROM warehouses WHERE id = ?").get(input.warehouseId);
    if (!warehouse) { res.status(400).json({ error: "Склад не найден" }); return; }
    const prepared = input.items.map((item) => {
      const product = db.prepare("SELECT id FROM products WHERE id = ? AND active = 1").get(item.productId);
      if (!product) throw new Error(`Товар #${item.productId} не найден или архивирован`);
      return item;
    });
    const total = prepared.reduce((sum, item) => sum + item.quantity * item.price, 0);
    const number = `ПТ-${String(Date.now()).slice(-8)}`;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = db.prepare("INSERT INTO purchases (number, supplier_id, warehouse_id, total) VALUES (?, ?, ?, ?)")
        .run(number, input.supplierId, input.warehouseId, total);
      const purchaseId = Number(result.lastInsertRowid);
      const insertItem = db.prepare("INSERT INTO purchase_items (purchase_id, product_id, quantity, price) VALUES (?, ?, ?, ?)");
      for (const item of prepared) insertItem.run(purchaseId, item.productId, item.quantity, item.price);
      db.exec("COMMIT");
      res.status(201).json({ id: purchaseId, number, supplierId: input.supplierId, warehouseId: input.warehouseId, status: "draft", total, items: prepared });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Товар #")) { res.status(400).json({ error: error.message }); return; }
    handleWriteError(error, next, res);
  }
});

app.post("/api/purchases/:id/receive", allowRoles("admin", "director", "manager", "storekeeper"), async (req, res, next) => {
  try {
    const purchaseId = Number(req.params.id);
    if (!Number.isSafeInteger(purchaseId) || purchaseId <= 0) { res.status(400).json({ error: "Некорректный номер закупки" }); return; }
    if (prisma) {
      const result = await prisma.$transaction(async (tx) => {
        const purchase = await tx.purchase.findUnique({ where: { id: purchaseId }, include: { items: true } });
        if (!purchase) throw new ApiError(404, "Закупка не найдена");
        if (purchase.status !== "draft") throw new ApiError(409, "Поступление уже проведено");
        if (!purchase.items.length) throw new ApiError(409, "В закупке нет товарных строк");
        const claimed = await tx.purchase.updateMany({ where: { id: purchaseId, status: "draft" }, data: { status: "received", receivedAt: new Date() } });
        if (!claimed.count) throw new ApiError(409, "Поступление уже проведено");
        for (const item of purchase.items) {
          await tx.stock.upsert({
            where: { productId_warehouseId: { productId: item.productId, warehouseId: purchase.warehouseId } },
            create: { productId: item.productId, warehouseId: purchase.warehouseId, quantity: item.quantity },
            update: { quantity: { increment: item.quantity } }
          });
          await tx.movement.create({ data: { type: "receipt", productId: item.productId, warehouseId: purchase.warehouseId, quantity: item.quantity, document: purchase.number } });
        }
        return { id: purchase.id, number: purchase.number, status: "received", receivedItems: purchase.items.length };
      });
      res.json(result);
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const purchase = db.prepare("SELECT id, number, warehouse_id AS warehouseId, status FROM purchases WHERE id = ?")
        .get(purchaseId) as { id: number; number: string; warehouseId: number; status: string } | undefined;
      if (!purchase) { db.exec("ROLLBACK"); res.status(404).json({ error: "Закупка не найдена" }); return; }
      if (purchase.status !== "draft") { db.exec("ROLLBACK"); res.status(409).json({ error: "Поступление уже проведено" }); return; }
      const items = db.prepare("SELECT product_id AS productId, quantity FROM purchase_items WHERE purchase_id = ?").all(purchaseId) as Array<{ productId: number; quantity: number }>;
      if (!items.length) { db.exec("ROLLBACK"); res.status(409).json({ error: "В закупке нет товарных строк" }); return; }
      const addStock = db.prepare(`INSERT INTO stock (product_id, warehouse_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT(product_id, warehouse_id) DO UPDATE SET quantity = quantity + excluded.quantity`);
      const movement = db.prepare("INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('receipt', ?, ?, ?, ?)");
      for (const item of items) {
        addStock.run(item.productId, purchase.warehouseId, item.quantity);
        movement.run(item.productId, purchase.warehouseId, item.quantity, purchase.number);
      }
      db.prepare("UPDATE purchases SET status = 'received', received_at = CURRENT_TIMESTAMP WHERE id = ?").run(purchaseId);
      db.exec("COMMIT");
      res.json({ id: purchaseId, number: purchase.number, status: "received", receivedItems: items.length });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) { next(error); }
});

const saleSchema = z.object({
  clientId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  status: z.enum(["draft", "completed"]).optional().default("completed"),
  initialPayment: z.number().finite().min(0).optional().default(0),
  paymentMethod: z.enum(["cash", "card", "transfer"]).optional().default("transfer"),
  items: z.array(z.object({
    productId: z.number().int().positive(),
    quantity: z.number().int().positive(),
    discount: z.number().min(0).max(100).default(0)
  })).min(1)
}).refine((sale) => sale.status !== "draft" || sale.initialPayment === 0, {
  message: "Оплату можно принять только после проведения продажи"
}).refine((sale) => new Set(sale.items.map((item) => item.productId)).size === sale.items.length, {
  message: "Один товар нельзя указывать в нескольких строках продажи"
});

const paymentSchema = z.object({
  amount: z.number().finite().positive(),
  method: z.enum(["cash", "card", "transfer"]),
  reference: z.string().trim().max(100).optional().default("")
});

app.get("/api/sales", allowRoles("admin", "director", "manager", "accountant"), async (_req, res, next) => {
  if (prisma) {
    try {
      const sales = await prisma.sale.findMany({ include: { client: true, warehouse: true }, orderBy: { createdAt: "desc" } });
      res.json(sales.map((sale) => ({
        id: sale.id, number: sale.number, clientId: sale.clientId, client: sale.client?.name ?? "",
        warehouseId: sale.warehouseId, warehouse: sale.warehouse.name, status: sale.status,
        total: sale.total, paidAmount: sale.paidAmount, debt: sale.status === "completed" ? Math.max(sale.total - sale.paidAmount, 0) : 0,
        paymentStatus: sale.paidAmount >= sale.total ? "paid" : sale.paidAmount > 0 ? "partially_paid" : "unpaid",
        createdAt: sale.createdAt
      })));
    } catch (error) { next(error); }
    return;
  }
  const rows = db.prepare(`
    SELECT s.id, s.number, s.client_id AS clientId, p.name AS client,
           s.warehouse_id AS warehouseId, w.name AS warehouse, s.status, s.total,
           s.paid_amount AS paidAmount, CASE WHEN s.status = 'completed' THEN MAX(s.total - s.paid_amount, 0) ELSE 0 END AS debt,
           CASE WHEN s.paid_amount >= s.total THEN 'paid'
                WHEN s.paid_amount > 0 THEN 'partially_paid' ELSE 'unpaid' END AS paymentStatus,
           s.created_at AS createdAt
    FROM sales s JOIN partners p ON p.id = s.client_id
    JOIN warehouses w ON w.id = s.warehouse_id
    ORDER BY s.created_at DESC
  `).all();
  res.json(rows);
});

app.post("/api/sales", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const input = saleSchema.parse(req.body);
    if (prisma) {
      const number = `РН-${String(Date.now()).slice(-6)}`;
      const result = await prisma.$transaction(async (tx) => {
        const client = await tx.partner.findFirst({ where: { id: input.clientId, type: "client" } });
        if (!client) throw new ApiError(400, "Клиент не найден");
        if (!await tx.warehouse.findUnique({ where: { id: input.warehouseId } })) throw new ApiError(400, "Склад не найден");
        const prepared: Array<{ productId: number; quantity: number; discount: number; price: number; name: string }> = [];
        let total = 0;
        for (const item of input.items) {
          const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
          if (!product) throw new ApiError(400, `Товар #${item.productId} не найден`);
          if (input.status === "completed") {
            const balance = await tx.stock.findUnique({ where: { productId_warehouseId: { productId: item.productId, warehouseId: input.warehouseId } } });
            if (!balance || balance.quantity < item.quantity) throw new ApiError(409, `Недостаточно товара «${product.name}»: доступно ${balance?.quantity ?? 0}`);
          }
          total += product.salePrice * item.quantity * (1 - item.discount / 100);
          prepared.push({ ...item, price: product.salePrice, name: product.name });
        }
        total = Math.round((total + Number.EPSILON) * 100) / 100;
        if (input.initialPayment > total) throw new ApiError(400, "Первоначальная оплата не может превышать сумму продажи");
        if (input.status === "completed") {
          for (const item of prepared) {
            const changed = await tx.stock.updateMany({
              where: { productId: item.productId, warehouseId: input.warehouseId, quantity: { gte: item.quantity } },
              data: { quantity: { decrement: item.quantity } }
            });
            if (!changed.count) throw new ApiError(409, `Остаток товара «${item.name}» изменился, повторите продажу`);
          }
        }
        const sale = await tx.sale.create({ data: {
          number, clientId: input.clientId, warehouseId: input.warehouseId, status: input.status, total, paidAmount: input.initialPayment,
          items: { create: prepared.map(({ productId, quantity, discount, price }) => ({ productId, quantity, discount, price })) },
          ...(input.initialPayment > 0 ? { payments: { create: { amount: input.initialPayment, method: input.paymentMethod } } } : {})
        } });
        if (input.status === "completed") {
          for (const item of prepared) await tx.movement.create({ data: { type: "sale", productId: item.productId, warehouseId: input.warehouseId, quantity: -item.quantity, document: number } });
        }
        if (input.initialPayment > 0) await tx.financeOperation.create({ data: { type: "income", category: "Продажи", amount: input.initialPayment, description: "Оплата по реализации", document: number } });
        return { id: sale.id, number, status: sale.status, total, paidAmount: input.initialPayment,
          debt: input.status === "completed" ? total - input.initialPayment : 0, paymentStatus: input.initialPayment === total ? "paid" : input.initialPayment > 0 ? "partially_paid" : "unpaid" };
      });
      res.status(201).json(result);
      return;
    }
    if (!db.prepare("SELECT id FROM partners WHERE id = ? AND type = 'client'").get(input.clientId)) {
      res.status(400).json({ error: "Клиент не найден" }); return;
    }
    if (!db.prepare("SELECT id FROM warehouses WHERE id = ?").get(input.warehouseId)) {
      res.status(400).json({ error: "Склад не найден" }); return;
    }
    const number = `РН-${String(Date.now()).slice(-6)}`;
    let total = 0;
    const prepared = input.items.map((item) => {
      const product = db.prepare("SELECT id, name, sale_price AS price FROM products WHERE id = ? AND active = 1").get(item.productId) as { id: number; name: string; price: number } | undefined;
      if (!product) throw new ApiError(400, `Товар #${item.productId} не найден`);
      if (input.status === "completed") {
        const balance = db.prepare("SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?").get(item.productId, input.warehouseId) as { quantity: number } | undefined;
        if (!balance || balance.quantity < item.quantity) {
          throw new ApiError(409, `Недостаточно товара «${product.name}»: доступно ${balance?.quantity ?? 0}`);
        }
      }
      total += product.price * item.quantity * (1 - item.discount / 100);
      return { ...item, price: product.price };
    });
    total = Math.round((total + Number.EPSILON) * 100) / 100;
    if (input.initialPayment > total) { res.status(400).json({ error: "Первоначальная оплата не может превышать сумму продажи" }); return; }

    db.exec("BEGIN IMMEDIATE");
    try {
      const sale = db.prepare("INSERT INTO sales (number, client_id, warehouse_id, status, total, paid_amount) VALUES (?, ?, ?, ?, ?, ?)")
        .run(number, input.clientId, input.warehouseId, input.status, total, input.initialPayment);
      const saleId = Number(sale.lastInsertRowid);
      const addItem = db.prepare("INSERT INTO sale_items (sale_id, product_id, quantity, price, discount) VALUES (?, ?, ?, ?, ?)");
      const reduceStock = db.prepare("UPDATE stock SET quantity = quantity - ? WHERE product_id = ? AND warehouse_id = ?");
      const movement = db.prepare("INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('sale', ?, ?, ?, ?)");
      for (const item of prepared) {
        addItem.run(saleId, item.productId, item.quantity, item.price, item.discount);
        if (input.status === "completed") {
          reduceStock.run(item.quantity, item.productId, input.warehouseId);
          movement.run(item.productId, input.warehouseId, -item.quantity, number);
        }
      }
      if (input.initialPayment > 0) {
        db.prepare("INSERT INTO sale_payments (sale_id, amount, method) VALUES (?, ?, ?)").run(saleId, input.initialPayment, input.paymentMethod);
        db.prepare("INSERT INTO finance_operations (type, category, amount, description, document) VALUES ('income', 'Продажи', ?, 'Оплата по реализации', ?)").run(input.initialPayment, number);
      }
      db.exec("COMMIT");
      res.status(201).json({ id: saleId, number, status: input.status, total, paidAmount: input.initialPayment, debt: input.status === "completed" ? total - input.initialPayment : 0, paymentStatus: input.initialPayment === total ? "paid" : input.initialPayment > 0 ? "partially_paid" : "unpaid" });
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

app.post("/api/sales/:id/complete", allowRoles("admin", "director", "manager"), async (req, res, next) => {
  try {
    const saleId = Number(req.params.id);
    if (!Number.isSafeInteger(saleId) || saleId <= 0) { res.status(400).json({ error: "Некорректный номер продажи" }); return; }
    if (prisma) {
      const completed = await prisma.$transaction(async (tx) => {
        const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: { include: { product: true } } } });
        if (!sale) throw new ApiError(404, "Продажа не найдена");
        if (sale.status !== "draft") throw new ApiError(409, "Провести можно только черновик продажи");
        for (const item of sale.items) {
          if (!item.product.active) throw new ApiError(409, `Товар «${item.product.name}» архивирован`);
          const balance = await tx.stock.findUnique({ where: { productId_warehouseId: { productId: item.productId, warehouseId: sale.warehouseId } } });
          if (!balance || balance.quantity < item.quantity) throw new ApiError(409, `Недостаточно товара «${item.product.name}»: доступно ${balance?.quantity ?? 0}`);
        }
        for (const item of sale.items) {
          const changed = await tx.stock.updateMany({
            where: { productId: item.productId, warehouseId: sale.warehouseId, quantity: { gte: item.quantity } },
            data: { quantity: { decrement: item.quantity } }
          });
          if (!changed.count) throw new ApiError(409, `Остаток товара «${item.product.name}» изменился, повторите проведение`);
        }
        const changedSale = await tx.sale.updateMany({ where: { id: saleId, status: "draft" }, data: { status: "completed" } });
        if (!changedSale.count) throw new ApiError(409, "Продажа уже изменилась; обновите список и повторите действие");
        for (const item of sale.items) await tx.movement.create({ data: { type: "sale", productId: item.productId, warehouseId: sale.warehouseId, quantity: -item.quantity, document: sale.number } });
        return { id: sale.id, number: sale.number, status: "completed", total: sale.total, paidAmount: sale.paidAmount,
          debt: Math.max(0, sale.total - sale.paidAmount), paymentStatus: sale.paidAmount >= sale.total ? "paid" : sale.paidAmount > 0 ? "partially_paid" : "unpaid" };
      });
      res.json(completed);
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const sale = db.prepare("SELECT id, number, warehouse_id AS warehouseId, status, total, paid_amount AS paidAmount FROM sales WHERE id = ?")
        .get(saleId) as { id: number; number: string; warehouseId: number; status: string; total: number; paidAmount: number } | undefined;
      if (!sale) { db.exec("ROLLBACK"); res.status(404).json({ error: "Продажа не найдена" }); return; }
      if (sale.status !== "draft") { db.exec("ROLLBACK"); res.status(409).json({ error: "Провести можно только черновик продажи" }); return; }
      const items = db.prepare(`SELECT si.product_id AS productId, si.quantity, p.name, p.active
        FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?`).all(saleId) as Array<{ productId: number; quantity: number; name: string; active: number }>;
      for (const item of items) {
        if (!item.active) { db.exec("ROLLBACK"); res.status(409).json({ error: `Товар «${item.name}» архивирован` }); return; }
        const balance = db.prepare("SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?").get(item.productId, sale.warehouseId) as { quantity: number } | undefined;
        if (!balance || balance.quantity < item.quantity) {
          db.exec("ROLLBACK"); res.status(409).json({ error: `Недостаточно товара «${item.name}»: доступно ${balance?.quantity ?? 0}` }); return;
        }
      }
      const decrement = db.prepare("UPDATE stock SET quantity = quantity - ? WHERE product_id = ? AND warehouse_id = ? AND quantity >= ?");
      const movement = db.prepare("INSERT INTO movements (type, product_id, warehouse_id, quantity, document) VALUES ('sale', ?, ?, ?, ?)");
      for (const item of items) {
        if (!decrement.run(item.quantity, item.productId, sale.warehouseId, item.quantity).changes) {
          db.exec("ROLLBACK"); res.status(409).json({ error: `Остаток товара «${item.name}» изменился; обновите список` }); return;
        }
        movement.run(item.productId, sale.warehouseId, -item.quantity, sale.number);
      }
      db.prepare("UPDATE sales SET status = 'completed' WHERE id = ? AND status = 'draft'").run(saleId);
      db.exec("COMMIT");
      res.json({ id: sale.id, number: sale.number, status: "completed", total: sale.total, paidAmount: sale.paidAmount,
        debt: Math.max(0, sale.total - sale.paidAmount), paymentStatus: sale.paidAmount >= sale.total ? "paid" : sale.paidAmount > 0 ? "partially_paid" : "unpaid" });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) { next(error); }
});

app.get("/api/sales/:id/payments", allowRoles("admin", "director", "accountant", "manager"), async (req, res, next) => {
  const saleId = Number(req.params.id);
  if (prisma) {
    try {
      const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { id: true } });
      if (!sale) { res.status(404).json({ error: "Продажа не найдена" }); return; }
      res.json(await prisma.salePayment.findMany({ where: { saleId }, orderBy: { createdAt: "desc" }, select: { id: true, amount: true, method: true, reference: true, createdAt: true } }));
    } catch (error) { next(error); }
    return;
  }
  const sale = db.prepare("SELECT id FROM sales WHERE id = ?").get(saleId);
  if (!sale) { res.status(404).json({ error: "Продажа не найдена" }); return; }
  res.json(db.prepare(`SELECT id, amount, method, reference, created_at AS createdAt
    FROM sale_payments WHERE sale_id = ? ORDER BY created_at DESC`).all(saleId));
});

app.post("/api/sales/:id/payments", allowRoles("admin", "director", "manager", "accountant"), async (req, res, next) => {
  try {
    const saleId = Number(req.params.id);
    if (!Number.isSafeInteger(saleId) || saleId <= 0) { res.status(400).json({ error: "Некорректный номер продажи" }); return; }
    const input = paymentSchema.parse(req.body);
    if (prisma) {
      const result = await prisma.$transaction(async (tx) => {
        const sale = await tx.sale.findUnique({ where: { id: saleId } });
        if (!sale) throw new ApiError(404, "Продажа не найдена");
        if (sale.status !== "completed") throw new ApiError(409, "Сначала проведите продажу, затем принимайте оплату");
        const balance = Math.round((sale.total - sale.paidAmount + Number.EPSILON) * 100) / 100;
        if (input.amount > balance) throw new ApiError(409, `Сумма платежа превышает долг ${balance.toFixed(2)}`);
        const paidAmount = Math.round((sale.paidAmount + input.amount + Number.EPSILON) * 100) / 100;
        const changed = await tx.sale.updateMany({ where: { id: saleId, paidAmount: sale.paidAmount }, data: { paidAmount } });
        if (!changed.count) throw new ApiError(409, "Продажа одновременно изменена другим запросом; повторите платёж");
        const payment = await tx.salePayment.create({ data: { saleId, amount: input.amount, method: input.method, reference: input.reference || null } });
        await tx.financeOperation.create({ data: { type: "income", category: "Продажи", amount: input.amount, description: "Оплата по реализации", document: sale.number } });
        return { id: payment.id, saleId, amount: input.amount, paidAmount, debt: Math.max(0, sale.total - paidAmount), paymentStatus: paidAmount >= sale.total ? "paid" : "partially_paid" };
      });
      res.status(201).json(result);
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const sale = db.prepare("SELECT number, status, total, paid_amount AS paidAmount FROM sales WHERE id = ?")
        .get(saleId) as { number: string; status: string; total: number; paidAmount: number } | undefined;
      if (!sale) { db.exec("ROLLBACK"); res.status(404).json({ error: "Продажа не найдена" }); return; }
      if (sale.status !== "completed") { db.exec("ROLLBACK"); res.status(409).json({ error: "Сначала проведите продажу, затем принимайте оплату" }); return; }
      const balance = Math.round((sale.total - sale.paidAmount + Number.EPSILON) * 100) / 100;
      if (input.amount > balance) { db.exec("ROLLBACK"); res.status(409).json({ error: `Сумма платежа превышает долг ${balance.toFixed(2)}` }); return; }
      const payment = db.prepare("INSERT INTO sale_payments (sale_id, amount, method, reference) VALUES (?, ?, ?, ?)")
        .run(saleId, input.amount, input.method, input.reference);
      const paidAmount = Math.round((sale.paidAmount + input.amount + Number.EPSILON) * 100) / 100;
      db.prepare("UPDATE sales SET paid_amount = ? WHERE id = ?").run(paidAmount, saleId);
      db.prepare("INSERT INTO finance_operations (type, category, amount, description, document) VALUES ('income', 'Продажи', ?, 'Оплата по реализации', ?)").run(input.amount, sale.number);
      db.exec("COMMIT");
      res.status(201).json({ id: Number(payment.lastInsertRowid), saleId, amount: input.amount, paidAmount, debt: Math.max(0, sale.total - paidAmount), paymentStatus: paidAmount >= sale.total ? "paid" : "partially_paid" });
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  } catch (error) { next(error); }
});

app.use((req, res) => {
  res.status(404).json({ error: "Маршрут не найден" });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "Некорректные данные документа" });
    return;
  }
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const parserError = error as { type?: string };
  if (parserError?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Некорректный JSON в запросе" });
    return;
  }
  if (parserError?.type === "entity.too.large") {
    res.status(413).json({ error: "Размер запроса превышает допустимый предел" });
    return;
  }
  if (error && typeof error === "object" && "code" in error && (error.code === "P2002" || error.code === "P2003" || error.code === "P2034")) {
    res.status(409).json({ error: error.code === "P2002" ? "Запись с таким значением уже существует" : error.code === "P2003" ? "Запись используется в документах и не может быть удалена" : "Параллельная операция изменила остатки; повторите запрос" });
    return;
  }
  res.status(500).json({ error: "Внутренняя ошибка сервера" });
});

async function start() {
  await bootstrapPostgresAdmin();
  app.listen(port, () => console.log(`Enterprise API: http://localhost:${port}/api`));
}

void start().catch((error) => {
  console.error("Enterprise API failed to start", error);
  process.exitCode = 1;
});
