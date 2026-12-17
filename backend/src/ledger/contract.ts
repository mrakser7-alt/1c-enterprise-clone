import { z } from "zod";
import { ApiError, roles, validDay, type Role, type User } from "./model.js";

const email = z.string().trim().email().max(254).toLowerCase();
const passwordField = (min: number) =>
  z
    .string()
    .min(min)
    .max(72)
    .refine((v) => new TextEncoder().encode(v).length <= 72, "Пароль должен занимать не больше 72 байт");
export const loginSchema = z.object({ email, password: passwordField(1) });
export const employeeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email,
  password: passwordField(12),
  role: z.enum(roles),
});
const amount = z.number().finite().min(0).max(90_000_000_000_000).multipleOf(0.01);
const id = z.number().int().positive().max(2_147_483_647);
const quantity = z.number().int().positive().max(1_000_000);
const category = z.object({ name: z.string().trim().min(2).max(80) });
const warehouse = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  responsible: z.string().trim().min(2).max(100),
});
const product = z.object({
  sku: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  unit: z.string().trim().min(1).max(16),
  purchase_price: amount,
  sale_price: amount,
  min_stock: z.number().int().min(0).max(1_000_000),
});
const partner = z.object({
  type: z.enum(["client", "supplier"]),
  name: z.string().trim().min(2).max(160),
  inn: z
    .string()
    .trim()
    .regex(/^(?:\d{10}|\d{12})?$/, "Укажите 10 или 12 цифр ИНН")
    .default(""),
  phone: z.string().trim().max(32).default(""),
  email: z.union([email, z.literal("")]).default(""),
});
const method = z.enum(["transfer", "card", "cash"]);
const row = z.object({ productId: id, quantity });
const unique = (items: { productId: number }[]) =>
  new Set(items.map((item) => item.productId)).size === items.length;
const repeat = "Объедините повторяющиеся товары в одну строку";
const saleFields = z.object({
  clientId: id,
  warehouseId: id,
  items: z
    .array(row.extend({ discount: amount.max(100).default(0), expectedPrice: amount.optional() }))
    .min(1)
    .max(200)
    .refine(unique, repeat),
});
const sale = saleFields
  .extend({
    status: z.enum(["draft", "completed"]).default("completed"),
    initialPayment: amount.default(0),
    paymentMethod: method.default("transfer"),
  })
  .refine((value) => value.status !== "draft" || value.initialPayment === 0, "Сначала проведите продажу");
const transition = z.object({ revision: id.optional() });
const purchase = z.object({
  supplierId: id,
  warehouseId: id,
  items: z
    .array(row.extend({ price: amount }))
    .min(1)
    .max(200)
    .refine(unique, repeat),
});
const transfer = z
  .object({
    sourceWarehouseId: id,
    destinationWarehouseId: id,
    items: z.array(row).min(1).max(200).refine(unique, repeat),
  })
  .refine((value) => value.sourceWarehouseId !== value.destinationWarehouseId, "Укажите разные склады");
const inventory = z.object({
  warehouseId: id,
  items: z
    .array(
      z.object({
        productId: id,
        countedQuantity: z.number().int().min(0).max(1_000_000),
        expectedQuantity: z.number().int().min(0).optional(),
      }),
    )
    .min(1)
    .max(500)
    .refine(unique, repeat),
});
const payment = z.object({ amount: amount.positive(), method, reference: z.string().trim().max(100).default("") });
const expense = z.object({
  type: z.literal("expense").default("expense"),
  amount: amount.positive(),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().min(2).max(200),
  document: z.string().trim().max(100).default(""),
});
const day = z.string().refine(validDay, "Укажите существующую дату").optional();
const period = z
  .object({
    from: day,
    to: day,
    offsetMinutes: z.coerce.number().int().min(-720).max(840).default(0),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, "Дата начала позже даты окончания");
const movementFilter = z
  .object({
    type: z.enum(["receipt", "sale", "transfer", "inventory", "writeoff"]).optional(),
    warehouseId: z.coerce.number().int().positive().optional(),
    productId: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(200).default(50),
    offset: z.coerce.number().int().nonnegative().default(0),
    from: day,
    to: day,
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, "Дата начала позже даты окончания");

const admins: Role[] = ["admin"];
const directors: Role[] = ["admin", "director"];
const managers: Role[] = [...directors, "manager"];
const inventoryTeam: Role[] = [...directors, "storekeeper"];
const stock: Role[] = [...managers, "storekeeper"];
const finance: Role[] = [...directors, "accountant"];
const sales: Role[] = [...managers, "accountant"];
const empty = z.object({});

function route<T extends z.ZodType>(access: readonly Role[], schema: T, status = 200) {
  return { access, schema, status };
}

// Одна матрица прав и одни правила проверки для HTTP и локального хранилища.
export const operations = {
  "GET /auth/users": route(admins, empty),
  "POST /auth/users": route(admins, employeeSchema, 201),
  "PATCH /auth/users/:id": route(admins, z.object({ role: z.enum(roles), active: z.boolean() })),
  "GET /categories": route(stock, empty),
  "POST /categories": route(managers, category, 201),
  "PATCH /categories/:id": route(managers, category),
  "DELETE /categories/:id": route(admins, empty, 204),
  "GET /warehouses": route(roles, empty),
  "POST /warehouses": route(inventoryTeam, warehouse, 201),
  "PATCH /warehouses/:id": route(inventoryTeam, warehouse),
  "DELETE /warehouses/:id": route(admins, empty, 204),
  "GET /products": route(roles, empty),
  "GET /products/archive": route(directors, empty),
  "POST /products/:id/restore": route(directors, empty),
  "POST /products": route(
    managers,
    product.extend({
      unit: product.shape.unit.default("шт."),
      min_stock: product.shape.min_stock.default(0),
    }),
    201,
  ),
  "PATCH /products/:id": route(
    managers,
    product.partial().refine((v) => Object.keys(v).length > 0, "Передайте изменения товара"),
  ),
  "DELETE /products/:id": route(directors, empty, 204),
  "GET /partners": route(sales, z.object({ type: z.enum(["client", "supplier"]).optional() })),
  "POST /partners": route(sales, partner, 201),
  "PATCH /partners/:id": route(sales, partner),
  "DELETE /partners/:id": route(directors, empty, 204),
  "GET /stock": route(stock, empty),
  "GET /movements": route(stock, movementFilter),
  "POST /writeoffs": route(
    inventoryTeam,
    z.object({
      warehouseId: id,
      reason: z.string().trim().min(2).max(240),
      items: z.array(row).min(1).max(200).refine(unique, repeat),
    }),
    201,
  ),
  "GET /transfers": route(stock, empty),
  "POST /transfers": route(inventoryTeam, transfer, 201),
  "GET /inventory-counts": route(stock, empty),
  "POST /inventory-counts": route(inventoryTeam, inventory, 201),
  "GET /finances": route(finance, empty),
  "POST /finances": route(finance, expense, 201),
  "GET /purchases": route(roles, empty),
  "POST /purchases": route(sales, purchase, 201),
  "PATCH /purchases/:id": route(sales, purchase.extend({ revision: id })),
  "POST /purchases/:id/receive": route(stock, transition),
  "DELETE /purchases/:id": route(sales, transition, 204),
  "GET /sales": route(sales, empty),
  "POST /sales": route(managers, sale, 201),
  "PATCH /sales/:id": route(managers, saleFields.extend({ revision: id })),
  "POST /sales/:id/complete": route(managers, transition),
  "DELETE /sales/:id": route(managers, transition, 204),
  "GET /sales/:id/payments": route(sales, empty),
  "POST /sales/:id/payments": route(sales, payment, 201),
  "GET /dashboard": route(sales, period),
  "GET /reports": route(sales, period),
};
export type Operation = keyof typeof operations;
export type Input<K extends Operation> = z.output<(typeof operations)[K]["schema"]>;
type Payload<K extends Operation> = K extends "POST /auth/users"
  ? Omit<Input<K>, "password"> & { passwordHash: string }
  : Input<K>;
export type Handlers = { [K in Operation]: (input: Payload<K>, id: number, user: User) => unknown };
export const allowed = (key: Operation, role: Role) => operations[key].access.includes(role);
export function parseOperation(method: string, path: string, role: Role, data: unknown = {}) {
  const match = /\/(\d+)(?=\/|$)/.exec(path);
  const key = (method + " " + path.replace(/\/\d+(?=\/|$)/, "/:id")) as Operation;
  if (!Object.hasOwn(operations, key) || (key.includes(":id") && !match))
    throw new ApiError(404, "Маршрут не найден");
  if (!allowed(key, role)) throw new ApiError(403, "Недостаточно прав для этой операции");
  const parsed = operations[key].schema.safeParse(data);
  if (!parsed.success) {
    const hint = parsed.error.issues.find((issue) => issue.code === "custom" || /[А-Яа-я]/.test(issue.message));
    throw new ApiError(400, hint?.message ?? "Проверьте значения полей и формат данных");
  }
  return { key, id: match ? id.parse(Number(match[1])) : 0, input: parsed.data, status: operations[key].status };
}

export type Command = ReturnType<typeof parseOperation>;
export function execute(handlers: Handlers, command: Command, actor: User, passwordHash?: string) {
  const { key, id, input } = command;
  if (!allowed(key, actor.role)) throw new ApiError(403, "Недостаточно прав для этой операции");
  if (key === "PATCH /auth/users/:id" && id === actor.id)
    throw new ApiError(409, "Нельзя менять собственную роль или доступ");
  if (key === "POST /auth/users") {
    if (!passwordHash) throw new ApiError(400, "Не указан пароль");
    const { name, email, role } = input as Input<"POST /auth/users">;
    return handlers[key]({ name, email, role, passwordHash }, id, actor);
  }
  // Тип данных определён схемой выбранного маршрута выше.
  return handlers[key](input as never, id, actor);
}

export function asApiError(error: unknown) {
  if (error instanceof ApiError) return error;
  if (error instanceof z.ZodError) return new ApiError(400, "Проверьте введённые данные");
  const message = error instanceof Error ? error.message : "";
  const code = error && typeof error === "object" && "code" in error ? error.code : "";
  if (code === "P2002" || message.includes("UNIQUE constraint failed"))
    return new ApiError(409, "Запись с таким значением уже существует");
  if (code === "P2003" || message.includes("FOREIGN KEY constraint failed"))
    return new ApiError(409, "Запись используется в документах и не может быть удалена");
  if (code === "P2034") return new ApiError(409, "Данные изменились. Обновите список и повторите операцию");
  if (code === "P2025") return new ApiError(404, "Запись не найдена");
  return new ApiError(500, "Не удалось выполнить операцию");
}
