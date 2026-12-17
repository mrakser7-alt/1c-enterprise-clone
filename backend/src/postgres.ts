import type { PrismaClient, Prisma } from "./generated/prisma/client.js";
import type { Handlers, Input } from "./ledger/contract.js";
import {
  ApiError,
  balance,
  cents,
  checkPrice,
  checkRevision,
  documentNumber,
  documentTotal,
  type Sale,
  type Purchase,
} from "./ledger/model.js";
import { dashboard, summarize } from "./ledger/analytics.js";

type Store = Prisma.TransactionClient;
const productToApi = (p: {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  purchasePrice: number;
  salePrice: number;
  minStock: number;
  active: boolean;
  stock?: { quantity: number }[];
}) => ({
  id: p.id,
  sku: p.sku,
  name: p.name,
  category: p.category,
  unit: p.unit,
  purchase_price: p.purchasePrice,
  sale_price: p.salePrice,
  min_stock: p.minStock,
  active: Number(p.active),
  stock: p.stock?.reduce((sum, row) => sum + row.quantity, 0) ?? 0,
});
function productData<T extends Input<"PATCH /products/:id">>(p: T) {
  return {
    sku: p.sku,
    name: p.name,
    category: p.category,
    unit: p.unit,
    purchasePrice: p.purchase_price,
    salePrice: p.sale_price,
    minStock: p.min_stock,
  };
}
const itemProduct = { select: { name: true, sku: true, unit: true } };
const nameOnly = { select: { name: true } };

async function sales(db: Store): Promise<Sale[]> {
  const docs = await db.sale.findMany({
    include: {
      client: nameOnly,
      warehouse: nameOnly,
      items: { include: { product: itemProduct }, orderBy: { id: "asc" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return docs
    .map((s) => ({
      id: s.id,
      number: s.number,
      revision: s.revision,
      clientId: s.clientId,
      client: s.client?.name ?? "",
      warehouseId: s.warehouseId,
      warehouse: s.warehouse.name,
      status: s.status as Sale["status"],
      total: s.total,
      paidAmount: s.paidAmount,
      debt: s.status === "completed" ? balance(s.total, s.paidAmount) : 0,
      paymentStatus:
        s.paidAmount >= s.total
          ? ("paid" as const)
          : s.paidAmount > 0
            ? ("partially_paid" as const)
            : ("unpaid" as const),
      createdAt: s.createdAt.toISOString(),
      completedAt: s.completedAt?.toISOString() ?? null,
      items: s.items.map((i) => ({
        productId: i.productId,
        product: i.product.name,
        sku: i.product.sku,
        unit: i.product.unit,
        quantity: i.quantity,
        price: i.price,
        discount: i.discount,
      })),
    }))
    .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));
}
async function purchases(db: Store): Promise<Purchase[]> {
  const docs = await db.purchase.findMany({
    include: {
      supplier: nameOnly,
      warehouse: nameOnly,
      items: { include: { product: itemProduct }, orderBy: { id: "asc" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return docs
    .map((p) => ({
      id: p.id,
      number: p.number,
      revision: p.revision,
      supplierId: p.supplierId,
      supplier: p.supplier.name,
      warehouseId: p.warehouseId,
      warehouse: p.warehouse.name,
      status: p.status as Purchase["status"],
      total: p.total,
      createdAt: p.createdAt.toISOString(),
      receivedAt: p.receivedAt?.toISOString() ?? null,
      items: p.items.map((i) => ({
        productId: i.productId,
        product: i.product.name,
        sku: i.product.sku,
        unit: i.product.unit,
        quantity: i.quantity,
        price: i.price,
      })),
    }))
    .sort((a, b) => (b.receivedAt ?? b.createdAt).localeCompare(a.receivedAt ?? a.createdAt));
}
const products = async (db: Store) =>
  (await db.product.findMany({ where: { active: true }, include: { stock: true }, orderBy: { name: "asc" } })).map(
    productToApi,
  );
const stock = async (db: Store) =>
  (
    await db.stock.findMany({
      where: { product: { active: true } },
      include: { product: true, warehouse: nameOnly },
      orderBy: [{ product: { name: "asc" } }, { warehouse: { name: "asc" } }],
    })
  ).map((row) => ({
    productId: row.productId,
    sku: row.product.sku,
    name: row.product.name,
    category: row.product.category,
    warehouseId: row.warehouseId,
    warehouse: row.warehouse.name,
    quantity: row.quantity,
    minStock: row.product.minStock,
    purchasePrice: row.product.purchasePrice,
  }));
const warehouses = (db: Store) => db.warehouse.findMany({ orderBy: { name: "asc" } });
const finances = async (db: Store) =>
  (await db.financeOperation.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] })).map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));

export function postgresHandlers(prisma: PrismaClient): Handlers {
  const ledger = () =>
    prisma.$transaction(
      async (tx) => ({
        products: await products(tx),
        warehouses: await warehouses(tx),
        stock: await stock(tx),
        sales: await sales(tx),
        purchases: await purchases(tx),
        finances: await finances(tx),
        movements: (
          await tx.movement.findMany({
            select: {
              type: true,
              productId: true,
              warehouseId: true,
              quantity: true,
              createdAt: true,
              product: itemProduct,
            },
          })
        ).map((m) => ({
          ...m,
          product: m.product.name,
          unit: m.product.unit,
          sku: m.product.sku,
          createdAt: m.createdAt.toISOString(),
        })),
      }),
      { isolationLevel: "RepeatableRead" },
    );
  async function checkCategory(db: Store, name: string) {
    if (!(await db.category.findUnique({ where: { name } }))) throw new ApiError(400, "Категория не найдена");
  }
  return {
    "GET /auth/users": () =>
      prisma.user.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, email: true, name: true, role: true, active: true, createdAt: true },
      }),
    "POST /auth/users": (data) =>
      prisma.user.create({ data, select: { id: true, name: true, email: true, role: true } }),
    "PATCH /auth/users/:id": (data, id) =>
      prisma.user.update({
        where: { id },
        data: { ...data, authVersion: { increment: 1 } },
        select: { id: true, role: true, active: true },
      }),
    "GET /categories": () =>
      prisma.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    "POST /categories": (data) => prisma.category.create({ data }),
    "PATCH /categories/:id": ({ name }, id) =>
      prisma.$transaction(
        async (tx) => {
          const current = await tx.category.findUniqueOrThrow({ where: { id } });
          await tx.category.update({ where: { id }, data: { name } });
          await tx.product.updateMany({ where: { category: current.name }, data: { category: name } });
          return { id, name };
        },
        { isolationLevel: "Serializable" },
      ),
    "DELETE /categories/:id": (_, id) =>
      prisma.$transaction(
        async (tx) => {
          const category = await tx.category.findUniqueOrThrow({ where: { id } });
          if (await tx.product.count({ where: { category: category.name, active: true } }))
            throw new ApiError(409, "Сначала перенесите товары в другую категорию");
          await tx.category.delete({ where: { id } });
        },
        { isolationLevel: "Serializable" },
      ),
    "GET /warehouses": () => warehouses(prisma),
    "POST /warehouses": (data) => prisma.warehouse.create({ data }),
    "PATCH /warehouses/:id": (data, id) => prisma.warehouse.update({ where: { id }, data }),
    "DELETE /warehouses/:id": (_, id) => prisma.warehouse.delete({ where: { id } }),
    "GET /products": () => products(prisma),
    "GET /products/archive": async () =>
      (await prisma.product.findMany({ where: { active: false }, orderBy: { name: "asc" } })).map(productToApi),
    "POST /products/:id/restore": (_, id) =>
      prisma.$transaction(
        async (tx) => {
          const item = await tx.product.findUniqueOrThrow({ where: { id, active: false } });
          await tx.category.upsert({
            where: { name: item.category },
            create: { name: item.category },
            update: {},
          });
          await tx.product.update({ where: { id, active: false }, data: { active: true } });
          return { id, active: 1 };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /products": (input) =>
      prisma.$transaction(
        async (tx) => {
          await checkCategory(tx, input.category);
          const data = {
            ...input,
            purchasePrice: input.purchase_price,
            salePrice: input.sale_price,
            minStock: input.min_stock,
          };
          const { purchase_price, sale_price, min_stock, ...fields } = data;
          return productToApi(await tx.product.create({ data: fields }));
        },
        { isolationLevel: "Serializable" },
      ),
    "PATCH /products/:id": (input, id) =>
      prisma.$transaction(
        async (tx) => {
          if (input.category) await checkCategory(tx, input.category);
          return productToApi(
            await tx.product.update({
              where: { id, active: true },
              include: { stock: true },
              data: productData(input),
            }),
          );
        },
        { isolationLevel: "Serializable" },
      ),
    "DELETE /products/:id": (_, id) =>
      prisma.$transaction(
        async (tx) => {
          const item = await tx.product.findUniqueOrThrow({
            where: { id, active: true },
            include: {
              stock: { where: { quantity: { gt: 0 } } },
              purchaseItems: { where: { purchase: { status: "draft" } } },
              saleItems: { where: { sale: { status: "draft" } } },
            },
          });
          if (item.stock.length)
            throw new ApiError(409, "У товара есть остаток. Сначала спишите или реализуйте его");
          if (item.purchaseItems.length || item.saleItems.length)
            throw new ApiError(409, "Товар используется в черновике");
          await tx.product.update({ where: { id }, data: { active: false } });
        },
        { isolationLevel: "Serializable" },
      ),

    "GET /partners": ({ type }) => prisma.partner.findMany({ where: { type }, orderBy: { name: "asc" } }),
    "POST /partners": (data) => prisma.partner.create({ data }),
    "PATCH /partners/:id": (data, id) =>
      prisma.$transaction(
        async (tx) => {
          const linked =
            data.type === "client"
              ? await tx.purchase.count({ where: { supplierId: id } })
              : await tx.sale.count({ where: { clientId: id } });
          if (linked) throw new ApiError(409, "Тип контрагента уже закреплён в документах");
          return tx.partner.update({ where: { id }, data });
        },
        { isolationLevel: "Serializable" },
      ),
    "DELETE /partners/:id": (_, id) => prisma.partner.delete({ where: { id } }),
    "GET /stock": () => stock(prisma),
    "POST /writeoffs": (input) =>
      prisma.$transaction(
        async (tx) => {
          const { warehouseId, reason, items } = input;
          if (!(await tx.warehouse.findUnique({ where: { id: warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          const number = documentNumber("СП");
          for (const { productId, quantity } of items) {
            const change = await tx.stock.updateMany({
              where: { warehouseId, productId, quantity: { gte: quantity }, product: { active: true } },
              data: { quantity: { decrement: quantity } },
            });
            if (!change.count) throw new ApiError(409, "Недостаточно товара для списания. Проверьте остатки");
            await tx.movement.create({
              data: { warehouseId, productId, type: "writeoff", document: number, quantity: -quantity, reason },
            });
          }
          return { ...input, number };
        },
        { isolationLevel: "Serializable" },
      ),
    "GET /movements": async ({ limit, offset, from, to, ...filter }) => {
      const where = {
        ...filter,
        createdAt: {
          gte: from ? new Date(from + "T00:00:00Z") : undefined,
          lte: to ? new Date(to + "T23:59:59.999Z") : undefined,
        },
      };
      const [total, rows] = await prisma.$transaction([
        prisma.movement.count({ where }),
        prisma.movement.findMany({
          where,
          include: { product: itemProduct, warehouse: nameOnly },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: offset,
          take: limit,
        }),
      ]);
      return {
        total,
        offset,
        limit,
        items: rows.map((m) => ({
          ...m,
          product: m.product.name,
          unit: m.product.unit,
          warehouse: m.warehouse.name,
        })),
      };
    },
    "GET /transfers": async () =>
      (
        await prisma.stockTransfer.findMany({
          include: {
            sourceWarehouse: nameOnly,
            destinationWarehouse: nameOnly,
            items: { include: { product: nameOnly } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      ).map((doc) => ({
        ...doc,
        sourceWarehouse: doc.sourceWarehouse.name,
        destinationWarehouse: doc.destinationWarehouse.name,
        items: doc.items.map((item) => ({ ...item, product: item.product.name })),
      })),
    "GET /inventory-counts": async () =>
      (
        await prisma.inventoryCount.findMany({
          include: { warehouse: nameOnly, items: { include: { product: nameOnly } } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      ).map((doc) => ({
        ...doc,
        warehouse: doc.warehouse.name,
        items: doc.items.map((item) => ({ ...item, product: item.product.name })),
      })),
    "GET /finances": () => finances(prisma),
    "POST /finances": (data) => prisma.financeOperation.create({ data }),
    "GET /dashboard": async (filter) => dashboard(await ledger(), filter),
    "GET /reports": async (filter) => summarize(await ledger(), filter),
    "GET /sales": () => sales(prisma),
    "GET /purchases": () => purchases(prisma),
    "GET /sales/:id/payments": async (_, saleId) => {
      await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { id: true } });
      return prisma.salePayment.findMany({
        where: { saleId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, amount: true, method: true, reference: true, createdAt: true },
      });
    },
    "DELETE /sales/:id": async ({ revision }, id) => {
      if (!(await prisma.sale.deleteMany({ where: { id, status: "draft", revision } })).count)
        throw new ApiError(409, "Удалить можно только актуальный черновик");
    },
    "DELETE /purchases/:id": async ({ revision }, id) => {
      if (!(await prisma.purchase.deleteMany({ where: { id, status: "draft", revision } })).count)
        throw new ApiError(409, "Удалить можно только актуальный черновик");
    },
    "PATCH /purchases/:id": ({ supplierId, warehouseId, items, revision }, id) =>
      prisma.$transaction(
        async (tx) => {
          if (!(await tx.partner.findFirst({ where: { id: supplierId, type: "supplier" } })))
            throw new ApiError(400, "Поставщик не найден");
          if (!(await tx.warehouse.findUnique({ where: { id: warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          if (
            (await tx.product.count({ where: { id: { in: items.map((i) => i.productId) }, active: true } })) !==
            items.length
          )
            throw new ApiError(409, "Товар не найден или перенесён в архив");
          const total = documentTotal(items);
          const result = await tx.purchase.updateMany({
            where: { id, status: "draft", revision },
            data: { supplierId, warehouseId, total, revision: { increment: 1 } },
          });
          if (!result.count) throw new ApiError(409, "Заказ изменён или уже принят на склад. Проверьте документ");
          await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
          await tx.purchaseItem.createMany({ data: items.map((item) => ({ ...item, purchaseId: id })) });
          return { id, status: "draft", total, revision: revision + 1 };
        },
        { isolationLevel: "Serializable" },
      ),
    "PATCH /sales/:id": ({ clientId, warehouseId, items, revision }, id) =>
      prisma.$transaction(
        async (tx) => {
          if (!(await tx.partner.findFirst({ where: { id: clientId, type: "client" } })))
            throw new ApiError(400, "Клиент не найден");
          if (!(await tx.warehouse.findUnique({ where: { id: warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          const products = await tx.product.findMany({
            where: { id: { in: items.map((i) => i.productId) }, active: true },
          });
          const lines = items.map(({ productId, quantity, discount, expectedPrice }) => {
            const product = products.find((p) => p.id === productId);
            if (!product) throw new ApiError(409, "Товар не найден или перенесён в архив");
            return {
              productId,
              quantity,
              discount,
              price: checkPrice(product.salePrice, expectedPrice),
              saleId: id,
            };
          });
          const total = documentTotal(lines);
          const result = await tx.sale.updateMany({
            where: { id, status: "draft", revision },
            data: { clientId, warehouseId, total, revision: { increment: 1 } },
          });
          if (!result.count) throw new ApiError(409, "Заказ изменён или уже проведён. Проверьте документ");
          await tx.saleItem.deleteMany({ where: { saleId: id } });
          await tx.saleItem.createMany({ data: lines });
          return { id, status: "draft", total, revision: revision + 1 };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /purchases": (input) =>
      prisma.$transaction(
        async (tx) => {
          const { supplierId, warehouseId, items } = input;
          if (!(await tx.partner.findFirst({ where: { id: supplierId, type: "supplier" } })))
            throw new ApiError(400, "Поставщик не найден");
          if (!(await tx.warehouse.findUnique({ where: { id: warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          const available = await tx.product.count({
            where: { id: { in: items.map((i) => i.productId) }, active: true },
          });
          if (available !== items.length) throw new ApiError(400, "Товар не найден или перенесён в архив");
          return tx.purchase.create({
            data: {
              number: documentNumber("ПТ"),
              supplierId,
              warehouseId,
              total: documentTotal(items),
              items: { create: items },
            },
            include: { items: true },
          });
        },
        { isolationLevel: "Serializable" },
      ),

    "POST /transfers": (input) =>
      prisma.$transaction(
        async (tx) => {
          const number = documentNumber("ПМ");
          const [source, destination] = await Promise.all([
            tx.warehouse.findUnique({ where: { id: input.sourceWarehouseId } }),
            tx.warehouse.findUnique({ where: { id: input.destinationWarehouseId } }),
          ]);
          if (!source || !destination) throw new ApiError(400, "Укажите существующие склады");
          const items: Array<{ productId: number; product: string; quantity: number }> = [];
          for (const item of input.items) {
            const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
            if (!product) throw new ApiError(400, `Товар #${item.productId} не найден или архивирован`);
            const changed = await tx.stock.updateMany({
              where: {
                productId: item.productId,
                warehouseId: input.sourceWarehouseId,
                quantity: { gte: item.quantity },
              },
              data: { quantity: { decrement: item.quantity } },
            });
            if (!changed.count) {
              const balance = await tx.stock.findUnique({
                where: {
                  productId_warehouseId: { productId: item.productId, warehouseId: input.sourceWarehouseId },
                },
              });
              throw new ApiError(
                409,
                `Недостаточно товара «${product.name}» на складе отправления: доступно ${balance?.quantity ?? 0}`,
              );
            }
            await tx.stock.upsert({
              where: {
                productId_warehouseId: { productId: item.productId, warehouseId: input.destinationWarehouseId },
              },
              create: {
                productId: item.productId,
                warehouseId: input.destinationWarehouseId,
                quantity: item.quantity,
              },
              update: { quantity: { increment: item.quantity } },
            });
            items.push({ ...item, product: product.name });
          }
          const transfer = await tx.stockTransfer.create({
            data: {
              number,
              sourceWarehouseId: input.sourceWarehouseId,
              destinationWarehouseId: input.destinationWarehouseId,
              items: { create: items.map(({ productId, quantity }) => ({ productId, quantity })) },
            },
          });
          for (const item of items) {
            await tx.movement.createMany({
              data: [
                {
                  type: "transfer",
                  productId: item.productId,
                  warehouseId: input.sourceWarehouseId,
                  quantity: -item.quantity,
                  document: number,
                },
                {
                  type: "transfer",
                  productId: item.productId,
                  warehouseId: input.destinationWarehouseId,
                  quantity: item.quantity,
                  document: number,
                },
              ],
            });
          }
          return {
            id: transfer.id,
            number,
            sourceWarehouseId: input.sourceWarehouseId,
            destinationWarehouseId: input.destinationWarehouseId,
            status: "completed",
            items,
          };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /inventory-counts": (input) =>
      prisma.$transaction(
        async (tx) => {
          const number = documentNumber("ИНВ");
          if (!(await tx.warehouse.findUnique({ where: { id: input.warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          const prepared: Array<{
            productId: number;
            product: string;
            existed: boolean;
            expectedQuantity: number;
            countedQuantity: number;
            difference: number;
          }> = [];
          for (const item of input.items) {
            const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
            if (!product) throw new ApiError(400, `Товар #${item.productId} не найден или архивирован`);
            const balance = await tx.stock.findUnique({
              where: { productId_warehouseId: { productId: item.productId, warehouseId: input.warehouseId } },
            });
            const expectedQuantity = balance?.quantity ?? 0;
            if (item.expectedQuantity !== undefined && expectedQuantity !== item.expectedQuantity)
              throw new ApiError(409, "Остаток изменился. Откройте сверку заново");
            const difference = item.countedQuantity - expectedQuantity;
            prepared.push({
              productId: item.productId,
              product: product.name,
              existed: balance !== null,
              expectedQuantity,
              countedQuantity: item.countedQuantity,
              difference,
            });
          }
          const count = await tx.inventoryCount.create({
            data: {
              number,
              warehouseId: input.warehouseId,
              items: {
                create: prepared.map(({ productId, expectedQuantity, countedQuantity, difference }) => ({
                  productId,
                  expectedQuantity,
                  countedQuantity,
                  difference,
                })),
              },
            },
          });
          for (const item of prepared) {
            if (item.existed) {
              const changed = await tx.stock.updateMany({
                where: {
                  productId: item.productId,
                  warehouseId: input.warehouseId,
                  quantity: item.expectedQuantity,
                },
                data: { quantity: item.countedQuantity },
              });
              if (!changed.count)
                throw new ApiError(
                  409,
                  `Остаток товара «${item.product}» изменился во время инвентаризации; повторите её`,
                );
            } else {
              await tx.stock.create({
                data: {
                  productId: item.productId,
                  warehouseId: input.warehouseId,
                  quantity: item.countedQuantity,
                },
              });
            }
            if (item.difference !== 0)
              await tx.movement.create({
                data: {
                  type: "inventory",
                  productId: item.productId,
                  warehouseId: input.warehouseId,
                  quantity: item.difference,
                  document: number,
                },
              });
          }
          return { id: count.id, number, warehouseId: input.warehouseId, status: "completed", items: prepared };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /purchases/:id/receive": ({ revision }, purchaseId) =>
      prisma.$transaction(
        async (tx) => {
          const purchase = await tx.purchase.findUnique({
            where: { id: purchaseId },
            include: { items: { include: { product: true } } },
          });
          if (!purchase) throw new ApiError(404, "Закупка не найдена");
          checkRevision(purchase.revision, revision);
          if (purchase.status !== "draft") throw new ApiError(409, "Поступление уже проведено");
          if (!purchase.items.length) throw new ApiError(409, "В закупке нет товарных строк");
          const claimed = await tx.purchase.updateMany({
            where: { id: purchaseId, status: "draft" },
            data: { status: "received", receivedAt: new Date() },
          });
          if (!claimed.count) throw new ApiError(409, "Поступление уже проведено");
          for (const item of purchase.items) {
            if (!item.product.active) throw new ApiError(409, "Товар перенесён в архив");
            await tx.stock.upsert({
              where: { productId_warehouseId: { productId: item.productId, warehouseId: purchase.warehouseId } },
              create: { productId: item.productId, warehouseId: purchase.warehouseId, quantity: item.quantity },
              update: { quantity: { increment: item.quantity } },
            });
            await tx.movement.create({
              data: {
                type: "receipt",
                productId: item.productId,
                warehouseId: purchase.warehouseId,
                quantity: item.quantity,
                document: purchase.number,
              },
            });
          }
          return {
            id: purchase.id,
            number: purchase.number,
            status: "received",
            receivedItems: purchase.items.length,
          };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /sales": (input) =>
      prisma.$transaction(
        async (tx) => {
          const number = documentNumber("РН");
          const client = await tx.partner.findFirst({ where: { id: input.clientId, type: "client" } });
          if (!client) throw new ApiError(400, "Клиент не найден");
          if (!(await tx.warehouse.findUnique({ where: { id: input.warehouseId } })))
            throw new ApiError(400, "Склад не найден");
          const prepared: Array<{
            productId: number;
            quantity: number;
            discount: number;
            price: number;
            name: string;
          }> = [];
          for (const item of input.items) {
            const product = await tx.product.findFirst({ where: { id: item.productId, active: true } });
            if (!product) throw new ApiError(400, `Товар #${item.productId} не найден`);
            if (input.status === "completed") {
              const balance = await tx.stock.findUnique({
                where: { productId_warehouseId: { productId: item.productId, warehouseId: input.warehouseId } },
              });
              if (!balance || balance.quantity < item.quantity)
                throw new ApiError(
                  409,
                  `Недостаточно товара «${product.name}»: доступно ${balance?.quantity ?? 0}`,
                );
            }
            prepared.push({
              ...item,
              price: checkPrice(product.salePrice, item.expectedPrice),
              name: product.name,
            });
          }
          const total = documentTotal(prepared);
          if (input.initialPayment > total)
            throw new ApiError(400, "Первоначальная оплата не может превышать сумму продажи");
          if (input.status === "completed") {
            for (const item of prepared) {
              const changed = await tx.stock.updateMany({
                where: {
                  productId: item.productId,
                  warehouseId: input.warehouseId,
                  quantity: { gte: item.quantity },
                },
                data: { quantity: { decrement: item.quantity } },
              });
              if (!changed.count)
                throw new ApiError(409, `Остаток товара «${item.name}» изменился, повторите продажу`);
            }
          }
          const sale = await tx.sale.create({
            data: {
              number,
              clientId: input.clientId,
              warehouseId: input.warehouseId,
              status: input.status,
              completedAt: input.status === "completed" ? new Date() : null,
              total,
              paidAmount: input.initialPayment,
              items: {
                create: prepared.map(({ productId, quantity, discount, price }) => ({
                  productId,
                  quantity,
                  discount,
                  price,
                })),
              },
              ...(input.initialPayment > 0
                ? { payments: { create: { amount: input.initialPayment, method: input.paymentMethod } } }
                : {}),
            },
          });
          if (input.status === "completed") {
            for (const item of prepared)
              await tx.movement.create({
                data: {
                  type: "sale",
                  productId: item.productId,
                  warehouseId: input.warehouseId,
                  quantity: -item.quantity,
                  document: number,
                },
              });
          }
          if (input.initialPayment > 0)
            await tx.financeOperation.create({
              data: {
                type: "income",
                category: "Продажи",
                amount: input.initialPayment,
                description: "Оплата по реализации",
                document: number,
              },
            });
          return {
            id: sale.id,
            number,
            revision: sale.revision,
            status: sale.status,
            total,
            paidAmount: input.initialPayment,
            debt: input.status === "completed" ? balance(total, input.initialPayment) : 0,
            paymentStatus:
              input.initialPayment === total ? "paid" : input.initialPayment > 0 ? "partially_paid" : "unpaid",
          };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /sales/:id/complete": ({ revision }, saleId) =>
      prisma.$transaction(
        async (tx) => {
          const sale = await tx.sale.findUnique({
            where: { id: saleId },
            include: { items: { include: { product: true } } },
          });
          if (!sale) throw new ApiError(404, "Продажа не найдена");
          checkRevision(sale.revision, revision);
          if (sale.status !== "draft") throw new ApiError(409, "Провести можно только черновик продажи");
          for (const item of sale.items) {
            if (!item.product.active) throw new ApiError(409, `Товар «${item.product.name}» архивирован`);
            const balance = await tx.stock.findUnique({
              where: { productId_warehouseId: { productId: item.productId, warehouseId: sale.warehouseId } },
            });
            if (!balance || balance.quantity < item.quantity)
              throw new ApiError(
                409,
                `Недостаточно товара «${item.product.name}»: доступно ${balance?.quantity ?? 0}`,
              );
          }
          for (const item of sale.items) {
            const changed = await tx.stock.updateMany({
              where: {
                productId: item.productId,
                warehouseId: sale.warehouseId,
                quantity: { gte: item.quantity },
              },
              data: { quantity: { decrement: item.quantity } },
            });
            if (!changed.count)
              throw new ApiError(409, `Остаток товара «${item.product.name}» изменился, повторите проведение`);
          }
          const changedSale = await tx.sale.updateMany({
            where: { id: saleId, status: "draft" },
            data: { status: "completed", completedAt: new Date() },
          });
          if (!changedSale.count)
            throw new ApiError(409, "Продажа уже изменилась; обновите список и повторите действие");
          for (const item of sale.items)
            await tx.movement.create({
              data: {
                type: "sale",
                productId: item.productId,
                warehouseId: sale.warehouseId,
                quantity: -item.quantity,
                document: sale.number,
              },
            });
          return {
            id: sale.id,
            number: sale.number,
            status: "completed",
            total: sale.total,
            paidAmount: sale.paidAmount,
            debt: balance(sale.total, sale.paidAmount),
            paymentStatus:
              sale.paidAmount >= sale.total ? "paid" : sale.paidAmount > 0 ? "partially_paid" : "unpaid",
          };
        },
        { isolationLevel: "Serializable" },
      ),
    "POST /sales/:id/payments": (input, saleId) =>
      prisma.$transaction(
        async (tx) => {
          const sale = await tx.sale.findUnique({ where: { id: saleId } });
          if (!sale) throw new ApiError(404, "Продажа не найдена");
          if (sale.status !== "completed")
            throw new ApiError(409, "Сначала проведите продажу, затем принимайте оплату");
          const debt = balance(sale.total, sale.paidAmount);
          if (input.amount > debt) throw new ApiError(409, `Сумма платежа превышает долг ${debt.toFixed(2)}`);
          const paidAmount = (cents(sale.paidAmount) + cents(input.amount)) / 100;
          const changed = await tx.sale.updateMany({
            where: { id: saleId, paidAmount: sale.paidAmount },
            data: { paidAmount },
          });
          if (!changed.count)
            throw new ApiError(409, "Продажа одновременно изменена другим запросом; повторите платёж");
          const payment = await tx.salePayment.create({
            data: { saleId, amount: input.amount, method: input.method, reference: input.reference || null },
          });
          await tx.financeOperation.create({
            data: {
              type: "income",
              category: "Продажи",
              amount: input.amount,
              description: "Оплата по реализации",
              document: sale.number,
            },
          });
          return {
            id: payment.id,
            saleId,
            amount: input.amount,
            paidAmount,
            debt: balance(sale.total, paidAmount),
            paymentStatus: paidAmount >= sale.total ? "paid" : "partially_paid",
          };
        },
        { isolationLevel: "Serializable" },
      ),
  };
}
