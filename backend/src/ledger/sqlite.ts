import { dashboard, summarize } from "./analytics.js";
import { type Handlers } from "./contract.js";
import { ApiError, balance, cents, checkPrice, checkRevision, documentNumber, documentTotal } from "./model.js";
import { sqliteReads } from "./read.js";
import type { Sqlite } from "./schema.js";

export function transaction<T>(db: Sqlite, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function sqliteHandlers(db: Sqlite): Handlers {
  const read = sqliteReads(db);
  const requireChange = (result: { changes: number | bigint }) => {
    if (!result.changes) throw new ApiError(404, "Запись не найдена. Обновите список");
  };
  const requireCategory = (name: string) => {
    if (!db.prepare("SELECT id FROM categories WHERE name = ?").get(name))
      throw new ApiError(400, "Выберите существующую категорию");
  };
  const warehouse = (id: number) => {
    if (!db.prepare("SELECT id FROM warehouses WHERE id = ?").get(id)) throw new ApiError(400, "Склад не найден");
  };
  const product = (id: number) => {
    const item = db.prepare("SELECT name, sale_price AS price FROM products WHERE id = ? AND active = 1").get(id);
    if (!item) throw new ApiError(409, "Товар не найден или перенесён в архив");
    return { name: String(item.name), price: Number(item.price) };
  };
  function movement(
    type: string,
    document: string,
    productId: number,
    warehouseId: number,
    quantity: number,
    reason: string | null = null,
  ) {
    if (quantity < 0) {
      const result = db
        .prepare(
          `UPDATE stock SET quantity = quantity + ?
        WHERE product_id = ? AND warehouse_id = ? AND quantity >= ?`,
        )
        .run(quantity, productId, warehouseId, -quantity);
      if (!result.changes) {
        const available = db
          .prepare("SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?")
          .get(productId, warehouseId);
        throw new ApiError(
          409,
          `Недостаточно товара «${product(productId).name}». Доступно на складе — ${available?.quantity ?? 0}`,
        );
      }
    } else if (quantity > 0) {
      db.prepare(
        `INSERT INTO stock (product_id, warehouse_id, quantity) VALUES (?, ?, ?)
        ON CONFLICT(product_id, warehouse_id) DO UPDATE SET quantity = quantity + excluded.quantity`,
      ).run(productId, warehouseId, quantity);
    } else return;
    db.prepare(
      "INSERT INTO movements (type, product_id, warehouse_id, quantity, document,reason) VALUES (?, ?, ?, ?, ?,?)",
    ).run(type, productId, warehouseId, quantity, document, reason);
  }
  function recordPayment(saleId: number, number: string, amount: number, method: string, reference = "") {
    const payment = db
      .prepare("INSERT INTO sale_payments (sale_id,amount,method,reference) VALUES (?,?,?,?)")
      .run(saleId, amount, method, reference || null);
    db.prepare(
      `INSERT INTO finance_operations (type,category,amount,description,document)
      VALUES ('income', 'Продажи', ?, 'Оплата по реализации', ?)`,
    ).run(amount, number);
    return Number(payment.lastInsertRowid);
  }
  const state = (total: number, paid: number) => (paid >= total ? "paid" : paid > 0 ? "partially_paid" : "unpaid");
  function removeDraft(table: "sales" | "purchases", id: number, revision?: number) {
    if (
      !db
        .prepare(`DELETE FROM ${table} WHERE id = ? AND status = 'draft' AND revision=COALESCE(?,revision)`)
        .run(id, revision ?? null).changes
    )
      throw new ApiError(409, "Удалить можно только актуальный черновик");
  }
  return {
    "GET /auth/users": () =>
      db
        .prepare("SELECT id, email, name, role, active, created_at AS createdAt FROM users ORDER BY name,id")
        .all()
        .map((row) => ({ ...row, active: Boolean(row.active) })),
    "POST /auth/users": ({ name, email, role, passwordHash }) => {
      const result = db
        .prepare("INSERT INTO users (email,name,password_hash,role) VALUES (?,?,?,?)")
        .run(email, name, passwordHash, role);
      return { id: Number(result.lastInsertRowid), name, email, role };
    },
    "PATCH /auth/users/:id": ({ role, active }, id) => {
      requireChange(
        db
          .prepare("UPDATE users SET role=?, active=?,auth_version=auth_version+1 WHERE id=?")
          .run(role, Number(active), id),
      );
      return { id, role, active };
    },
    "GET /categories": () => db.prepare("SELECT id, name FROM categories ORDER BY name").all(),
    "POST /categories": ({ name }) => ({
      id: Number(db.prepare("INSERT INTO categories(name) VALUES (?)").run(name).lastInsertRowid),
      name,
    }),
    "PATCH /categories/:id": ({ name }, id) =>
      transaction(db, () => {
        const current = db.prepare("SELECT name FROM categories WHERE id=?").get(id);
        if (!current) throw new ApiError(404, "Категория не найдена");
        db.prepare("UPDATE categories SET name=? WHERE id=?").run(name, id);
        db.prepare("UPDATE products SET category=? WHERE category=? COLLATE NOCASE").run(
          name,
          String(current.name),
        );
        return { id, name };
      }),
    "DELETE /categories/:id": (_, id) =>
      transaction(db, () => {
        if (
          db
            .prepare("SELECT 1 FROM products p JOIN categories c ON p.category=c.name WHERE p.active=1 AND c.id=?")
            .get(id)
        )
          throw new ApiError(409, "Сначала перенесите товары в другую категорию");
        requireChange(db.prepare("DELETE FROM categories WHERE id=?").run(id));
      }),
    "GET /warehouses": read.warehouses,
    "POST /warehouses": (input) => {
      const result = db
        .prepare("INSERT INTO warehouses (name,address,responsible) VALUES (?,?,?)")
        .run(input.name, input.address, input.responsible);
      return { id: Number(result.lastInsertRowid), ...input };
    },
    "PATCH /warehouses/:id": (input, id) => {
      requireChange(
        db
          .prepare("UPDATE warehouses SET name=?, address=?, responsible=? WHERE id=?")
          .run(input.name, input.address, input.responsible, id),
      );
      return { id, ...input };
    },
    "DELETE /warehouses/:id": (_, id) => requireChange(db.prepare("DELETE FROM warehouses WHERE id=?").run(id)),
    "GET /products": read.products,
    "GET /products/archive": () =>
      db.prepare("SELECT *,0 AS stock FROM products WHERE active=0 ORDER BY name").all(),
    "POST /products/:id/restore": (_, id) =>
      transaction(db, () => {
        const product = db.prepare("SELECT category FROM products WHERE id=? AND active=0").get(id);
        if (!product) throw new ApiError(404, "Товар в архиве не найден");
        db.prepare("INSERT OR IGNORE INTO categories(name) VALUES (?)").run(String(product.category));
        db.prepare("UPDATE products SET active=1 WHERE id=?").run(id);
        return { id, active: 1 };
      }),
    "POST /products": (input) => {
      requireCategory(input.category);
      const result = db
        .prepare(
          `INSERT INTO products (sku,name,category,unit,purchase_price,sale_price,min_stock) VALUES (?,?,?,?,?,?,?)`,
        )
        .run(
          input.sku,
          input.name,
          input.category,
          input.unit,
          input.purchase_price,
          input.sale_price,
          input.min_stock,
        );
      return { id: Number(result.lastInsertRowid), ...input, stock: 0, active: 1 };
    },
    "PATCH /products/:id": (input, id) => {
      if (input.category) requireCategory(input.category);
      const fields = Object.keys(input) as (keyof typeof input)[];
      requireChange(
        db
          .prepare(`UPDATE products SET ${fields.map((field) => field + "=?").join(",")} WHERE id=? AND active=1`)
          .run(...fields.map((field) => input[field] ?? null), id),
      );
      return db
        .prepare(
          `SELECT p.*, COALESCE((SELECT SUM(quantity) FROM stock WHERE product_id=p.id),0) AS stock
        FROM products p WHERE p.id=?`,
        )
        .get(id);
    },
    "DELETE /products/:id": (_, id) =>
      transaction(db, () => {
        if (db.prepare("SELECT 1 FROM stock WHERE product_id=? AND quantity>0").get(id))
          throw new ApiError(409, "У товара есть остаток. Сначала спишите или реализуйте его");
        if (
          db
            .prepare(
              `SELECT 1 FROM sale_items i JOIN sales d ON d.id=i.sale_id WHERE i.product_id=? AND d.status='draft'
        UNION ALL SELECT 1 FROM purchase_items i JOIN purchases d ON d.id=i.purchase_id WHERE i.product_id=? AND d.status='draft'`,
            )
            .get(id, id)
        )
          throw new ApiError(409, "Товар используется в черновике");
        requireChange(db.prepare("UPDATE products SET active=0 WHERE id=? AND active=1").run(id));
      }),
    "GET /partners": ({ type }) =>
      type
        ? db.prepare("SELECT * FROM partners WHERE type=? ORDER BY name").all(type)
        : db.prepare("SELECT * FROM partners ORDER BY name").all(),
    "POST /partners": (input) => {
      const result = db
        .prepare("INSERT INTO partners (type,name,inn,phone,email) VALUES (?,?,?,?,?)")
        .run(input.type, input.name, input.inn, input.phone, input.email);
      return { id: Number(result.lastInsertRowid), ...input };
    },
    "PATCH /partners/:id": (input, id) => {
      const linked =
        input.type === "client"
          ? "SELECT 1 FROM purchases WHERE supplier_id=?"
          : "SELECT 1 FROM sales WHERE client_id=?";
      if (db.prepare(linked).get(id)) throw new ApiError(409, "Тип контрагента уже закреплён в документах");
      requireChange(
        db
          .prepare("UPDATE partners SET type=?, name=?, inn=?, phone=?, email=? WHERE id=?")
          .run(input.type, input.name, input.inn, input.phone, input.email, id),
      );
      return { id, ...input };
    },
    "DELETE /partners/:id": (_, id) => requireChange(db.prepare("DELETE FROM partners WHERE id=?").run(id)),
    "GET /stock": read.stock,
    "GET /movements": read.movements,
    "POST /writeoffs": (input) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        const number = documentNumber("СП");
        for (const item of input.items) {
          product(item.productId);
          movement("writeoff", number, item.productId, input.warehouseId, -item.quantity, input.reason);
        }
        return { ...input, number };
      }),
    "GET /transfers": read.transfers,
    "GET /inventory-counts": read.counts,
    "GET /finances": read.finances,
    "GET /purchases": read.purchases,
    "GET /sales": read.sales,
    "GET /reports": (filter) => summarize(read.ledger(), filter),
    "GET /dashboard": (filter) => dashboard(read.ledger(), filter),
    "POST /finances": (input) => {
      const result = db
        .prepare(
          `INSERT INTO finance_operations (type,category,amount,description,document) VALUES ('expense',?,?,?,?)`,
        )
        .run(input.category, input.amount, input.description, input.document || null);
      return { id: Number(result.lastInsertRowid), ...input, createdAt: new Date().toISOString() };
    },

    "POST /transfers": (input) =>
      transaction(db, () => {
        warehouse(input.sourceWarehouseId);
        warehouse(input.destinationWarehouseId);
        const number = documentNumber("ПМ");
        const id = Number(
          db
            .prepare(
              "INSERT INTO stock_transfers (number, source_warehouse_id, destination_warehouse_id) VALUES (?,?,?)",
            )
            .run(number, input.sourceWarehouseId, input.destinationWarehouseId).lastInsertRowid,
        );
        const items = input.items.map((item) => {
          const { name } = product(item.productId);
          db.prepare("INSERT INTO stock_transfer_items (transfer_id,product_id,quantity) VALUES (?,?,?)").run(
            id,
            item.productId,
            item.quantity,
          );
          movement("transfer", number, item.productId, input.sourceWarehouseId, -item.quantity);
          movement("transfer", number, item.productId, input.destinationWarehouseId, item.quantity);
          return { ...item, product: name };
        });
        return { id, number, ...input, status: "completed", items };
      }),
    "POST /inventory-counts": (input) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        const number = documentNumber("ИНВ");
        const id = Number(
          db
            .prepare("INSERT INTO inventory_counts(number,warehouse_id) VALUES (?,?)")
            .run(number, input.warehouseId).lastInsertRowid,
        );
        const items = input.items.map((item) => {
          const { name } = product(item.productId);
          const row = db
            .prepare("SELECT quantity FROM stock WHERE product_id=? AND warehouse_id=?")
            .get(item.productId, input.warehouseId);
          const expectedQuantity = Number(row?.quantity ?? 0);
          if (item.expectedQuantity !== undefined && item.expectedQuantity !== expectedQuantity)
            throw new ApiError(409, "Остаток изменился. Откройте сверку заново");
          const difference = item.countedQuantity - expectedQuantity;
          db.prepare(
            `INSERT INTO inventory_count_items (inventory_count_id,product_id,expected_quantity,counted_quantity,difference)
          VALUES (?,?,?,?,?)`,
          ).run(id, item.productId, expectedQuantity, item.countedQuantity, difference);
          movement("inventory", number, item.productId, input.warehouseId, difference);
          return { ...item, product: name, expectedQuantity, difference };
        });
        return { id, number, warehouseId: input.warehouseId, items, status: "completed" };
      }),
    "POST /purchases": (input) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        if (!db.prepare("SELECT id FROM partners WHERE id=? AND type='supplier'").get(input.supplierId))
          throw new ApiError(400, "Поставщик не найден");
        const total = documentTotal(input.items);
        const number = documentNumber("ПТ");
        const id = Number(
          db
            .prepare("INSERT INTO purchases (number,supplier_id,warehouse_id,total) VALUES (?,?,?,?)")
            .run(number, input.supplierId, input.warehouseId, total).lastInsertRowid,
        );
        for (const item of input.items) {
          product(item.productId);
          db.prepare("INSERT INTO purchase_items (purchase_id,product_id,quantity,price) VALUES (?,?,?,?)").run(
            id,
            item.productId,
            item.quantity,
            item.price,
          );
        }
        return { ...input, id, number, status: "draft", revision: 1, total };
      }),
    "PATCH /purchases/:id": (input, id) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        if (!db.prepare("SELECT id FROM partners WHERE id=? AND type='supplier'").get(input.supplierId))
          throw new ApiError(400, "Поставщик не найден");
        const total = documentTotal(input.items);
        const updated = db
          .prepare(
            `UPDATE purchases SET supplier_id=?,warehouse_id=?,total=?,revision=revision+1
        WHERE id=? AND status='draft' AND revision=?`,
          )
          .run(input.supplierId, input.warehouseId, total, id, input.revision);
        if (!updated.changes) throw new ApiError(409, "Заказ изменён или уже принят на склад. Проверьте документ");
        db.prepare("DELETE FROM purchase_items WHERE purchase_id=?").run(id);
        for (const item of input.items) {
          product(item.productId);
          db.prepare("INSERT INTO purchase_items (purchase_id,product_id,quantity,price) VALUES (?,?,?,?)").run(
            id,
            item.productId,
            item.quantity,
            item.price,
          );
        }
        return { id, status: "draft", total, revision: input.revision + 1 };
      }),
    "DELETE /purchases/:id": ({ revision }, id) => removeDraft("purchases", id, revision),
    "POST /purchases/:id/receive": ({ revision }, id) =>
      transaction(db, () => {
        const row = db
          .prepare("SELECT number,warehouse_id AS warehouseId,status,revision FROM purchases WHERE id=?")
          .get(id);
        if (!row) throw new ApiError(404, "Закупка не найдена");
        checkRevision(Number(row.revision), revision);
        if (row.status !== "draft") throw new ApiError(409, "Поступление уже проведено");
        const items = db
          .prepare("SELECT product_id AS productId,quantity FROM purchase_items WHERE purchase_id=?")
          .all(id);
        if (!items.length) throw new ApiError(409, "В закупке нет товаров");
        for (const item of items) {
          product(Number(item.productId));
          movement(
            "receipt",
            String(row.number),
            Number(item.productId),
            Number(row.warehouseId),
            Number(item.quantity),
          );
        }
        db.prepare("UPDATE purchases SET status='received',received_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
        return { id, number: row.number, status: "received", receivedItems: items.length };
      }),
    "POST /sales": (input) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        if (!db.prepare("SELECT id FROM partners WHERE id=? AND type='client'").get(input.clientId))
          throw new ApiError(400, "Клиент не найден");
        const items = input.items.map((item) => ({
          ...item,
          price: checkPrice(product(item.productId).price, item.expectedPrice),
        }));
        const total = documentTotal(items);
        const number = documentNumber("РН");
        const { initialPayment: paidAmount, status } = input;
        if (paidAmount > total) throw new ApiError(400, "Оплата превышает сумму продажи");
        const id = Number(
          db
            .prepare(
              `INSERT INTO sales (number,client_id,warehouse_id,status,total,paid_amount,completed_at)
        VALUES (?,?,?,?,?,?,CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP END)`,
            )
            .run(number, input.clientId, input.warehouseId, status, total, paidAmount, status).lastInsertRowid,
        );
        for (const item of items) {
          db.prepare("INSERT INTO sale_items (sale_id,product_id,quantity,price,discount) VALUES (?,?,?,?,?)").run(
            id,
            item.productId,
            item.quantity,
            item.price,
            item.discount,
          );
          if (status === "completed") movement("sale", number, item.productId, input.warehouseId, -item.quantity);
        }
        if (paidAmount) recordPayment(id, number, paidAmount, input.paymentMethod);
        return {
          id,
          number,
          status,
          total,
          revision: 1,
          paidAmount,
          debt: status === "completed" ? balance(total, paidAmount) : 0,
          paymentStatus: state(total, paidAmount),
        };
      }),
    "PATCH /sales/:id": (input, id) =>
      transaction(db, () => {
        warehouse(input.warehouseId);
        if (!db.prepare("SELECT id FROM partners WHERE id=? AND type='client'").get(input.clientId))
          throw new ApiError(400, "Клиент не найден");
        const items = input.items.map((item) => ({
          ...item,
          price: checkPrice(product(item.productId).price, item.expectedPrice),
        }));
        const total = documentTotal(items);
        const updated = db
          .prepare(
            `UPDATE sales SET client_id=?,warehouse_id=?,total=?,revision=revision+1
        WHERE id=? AND status='draft' AND revision=?`,
          )
          .run(input.clientId, input.warehouseId, total, id, input.revision);
        if (!updated.changes) throw new ApiError(409, "Заказ изменён или уже проведён. Проверьте документ");
        db.prepare("DELETE FROM sale_items WHERE sale_id=?").run(id);
        for (const item of items) {
          db.prepare("INSERT INTO sale_items (sale_id,product_id,quantity,price,discount) VALUES (?,?,?,?,?)").run(
            id,
            item.productId,
            item.quantity,
            item.price,
            item.discount,
          );
        }
        return { id, status: "draft", total, revision: input.revision + 1 };
      }),
    "DELETE /sales/:id": ({ revision }, id) => removeDraft("sales", id, revision),
    "POST /sales/:id/complete": ({ revision }, id) =>
      transaction(db, () => {
        const sale = db
          .prepare("SELECT number,warehouse_id AS warehouseId,status,total,revision FROM sales WHERE id=?")
          .get(id);
        if (!sale) throw new ApiError(404, "Продажа не найдена");
        checkRevision(Number(sale.revision), revision);
        if (sale.status !== "draft") throw new ApiError(409, "Продажа уже проведена");
        const items = db
          .prepare("SELECT product_id AS productId,quantity FROM sale_items WHERE sale_id=?")
          .all(id);
        if (!items.length) throw new ApiError(409, "В заказе нет товаров");
        for (const item of items) {
          product(Number(item.productId));
          movement(
            "sale",
            String(sale.number),
            Number(item.productId),
            Number(sale.warehouseId),
            -Number(item.quantity),
          );
        }
        db.prepare("UPDATE sales SET status='completed',completed_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
        return {
          id,
          number: sale.number,
          status: "completed",
          total: sale.total,
          paidAmount: 0,
          debt: sale.total,
          paymentStatus: state(Number(sale.total), 0),
        };
      }),
    "GET /sales/:id/payments": (_, id) => {
      if (!db.prepare("SELECT 1 FROM sales WHERE id=?").get(id)) throw new ApiError(404, "Продажа не найдена");
      return db
        .prepare(
          `SELECT id,amount,method,reference,created_at AS createdAt FROM sale_payments
        WHERE sale_id=? ORDER BY created_at DESC,id DESC`,
        )
        .all(id);
    },
    "POST /sales/:id/payments": (input, saleId) =>
      transaction(db, () => {
        const sale = db
          .prepare("SELECT number,status,total,paid_amount AS paid FROM sales WHERE id=?")
          .get(saleId);
        if (!sale) throw new ApiError(404, "Продажа не найдена");
        if (sale.status !== "completed") throw new ApiError(409, "Сначала проведите продажу");
        const total = Number(sale.total);
        const paidAmount = (cents(Number(sale.paid)) + cents(input.amount)) / 100;
        if (paidAmount > total) throw new ApiError(409, "Сумма платежа превышает долг");
        const id = recordPayment(saleId, String(sale.number), input.amount, input.method, input.reference);
        db.prepare("UPDATE sales SET paid_amount=? WHERE id=?").run(paidAmount, saleId);
        return {
          id,
          saleId,
          amount: input.amount,
          paidAmount,
          debt: balance(total, paidAmount),
          paymentStatus: state(total, paidAmount),
        };
      }),
  };
}
