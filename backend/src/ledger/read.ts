import type { Sqlite } from "./schema.js";
import type { Input } from "./contract.js";
import type { Finance, Movement, Product, Purchase, Sale, StockRow, Warehouse } from "./model.js";
import { balance } from "./model.js";

export function sqliteReads(db: Sqlite) {
  function products() {
    return db
      .prepare(
        `SELECT p.*, COALESCE(SUM(s.quantity), 0) AS stock
      FROM products p LEFT JOIN stock s ON s.product_id = p.id WHERE p.active = 1
      GROUP BY p.id ORDER BY p.name`,
      )
      .all() as Product[];
  }
  function warehouses() {
    return db.prepare("SELECT id, name, address, responsible FROM warehouses ORDER BY name").all() as Warehouse[];
  }
  function stock() {
    return db
      .prepare(
        `SELECT s.product_id AS productId, p.sku, p.name, p.category,
      s.warehouse_id AS warehouseId, w.name AS warehouse, s.quantity, p.min_stock AS minStock,
      p.purchase_price AS purchasePrice FROM stock s JOIN products p ON p.id = s.product_id
      JOIN warehouses w ON w.id = s.warehouse_id WHERE p.active = 1 ORDER BY p.name, w.name`,
      )
      .all() as StockRow[];
  }
  function finances() {
    return db
      .prepare(
        `SELECT id, type, category, amount, description, document, created_at AS createdAt
      FROM finance_operations ORDER BY created_at DESC, id DESC`,
      )
      .all() as Finance[];
  }
  function sales() {
    const rows = db
      .prepare(
        `SELECT s.id, s.number, s.revision, s.client_id AS clientId, COALESCE(p.name, '') AS client,
      s.warehouse_id AS warehouseId, w.name AS warehouse, s.status, s.total, s.paid_amount AS paidAmount,
      s.created_at AS createdAt, s.completed_at AS completedAt
      FROM sales s LEFT JOIN partners p ON p.id = s.client_id JOIN warehouses w ON w.id = s.warehouse_id
      ORDER BY COALESCE(s.completed_at, s.created_at) DESC, s.id DESC`,
      )
      .all() as Sale[];
    const items = db
      .prepare(
        `SELECT i.sale_id AS doc, i.product_id AS productId, p.name AS product,
      p.sku, p.unit, i.quantity, i.price, i.discount FROM sale_items i JOIN products p ON p.id = i.product_id ORDER BY i.id`,
      )
      .all();
    for (const sale of rows) {
      sale.debt = sale.status === "completed" ? balance(sale.total, sale.paidAmount) : 0;
      sale.paymentStatus =
        sale.paidAmount >= sale.total ? "paid" : sale.paidAmount > 0 ? "partially_paid" : "unpaid";
    }
    return attach(rows, items);
  }
  function purchases() {
    const rows = db
      .prepare(
        `SELECT p.id, p.number, p.revision, p.supplier_id AS supplierId, partner.name AS supplier,
      p.warehouse_id AS warehouseId, w.name AS warehouse, p.status, p.total, p.created_at AS createdAt, p.received_at AS receivedAt
      FROM purchases p JOIN partners partner ON partner.id = p.supplier_id JOIN warehouses w ON w.id = p.warehouse_id
      ORDER BY COALESCE(p.received_at,p.created_at) DESC, p.id DESC`,
      )
      .all() as Purchase[];
    return attach(
      rows,
      db
        .prepare(
          `SELECT i.purchase_id AS doc, i.product_id AS productId, p.name AS product,
      p.sku, p.unit, i.quantity, i.price FROM purchase_items i JOIN products p ON p.id = i.product_id ORDER BY i.id`,
        )
        .all(),
    );
  }
  function movements(filter: Input<"GET /movements">) {
    const { limit, offset, from, to } = filter;
    const conditions: string[] = [];
    const params: (number | string)[] = [];
    if (filter.type) {
      conditions.push("m.type = ?");
      params.push(filter.type);
    }
    if (filter.productId) {
      conditions.push("m.product_id = ?");
      params.push(filter.productId);
    }
    if (filter.warehouseId) {
      conditions.push("m.warehouse_id = ?");
      params.push(filter.warehouseId);
    }
    if (from) {
      conditions.push("date(m.created_at) >= ?");
      params.push(from);
    }
    if (to) {
      conditions.push("date(m.created_at) <= ?");
      params.push(to);
    }
    const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
    const total = Number(db.prepare("SELECT COUNT(*) AS count FROM movements m" + where).get(...params)?.count);
    const items = db
      .prepare(
        `SELECT m.id, m.type, p.id AS productId, p.name AS product, p.unit, w.id AS warehouseId,
      w.name AS warehouse, m.quantity, m.document, m.reason, m.created_at AS createdAt
      FROM movements m JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
      ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Movement[];
    return { items, total, limit, offset };
  }
  function transfers() {
    return attach(
      db
        .prepare(
          `SELECT t.id, t.number, t.source_warehouse_id AS sourceWarehouseId, a.name AS sourceWarehouse,
      t.destination_warehouse_id AS destinationWarehouseId, b.name AS destinationWarehouse, t.status, t.created_at AS createdAt
      FROM stock_transfers t JOIN warehouses a ON a.id=t.source_warehouse_id JOIN warehouses b ON b.id=t.destination_warehouse_id
      ORDER BY t.created_at DESC, t.id DESC`,
        )
        .all(),
      db
        .prepare(
          `SELECT i.transfer_id AS doc, i.product_id AS productId, p.name AS product, i.quantity
        FROM stock_transfer_items i JOIN products p ON p.id = i.product_id ORDER BY i.id`,
        )
        .all(),
    );
  }
  function counts() {
    return attach(
      db
        .prepare(
          `SELECT c.id, c.number, c.warehouse_id AS warehouseId, w.name AS warehouse,
      c.status, c.created_at AS createdAt FROM inventory_counts c JOIN warehouses w ON w.id=c.warehouse_id
      ORDER BY c.created_at DESC, c.id DESC`,
        )
        .all(),
      db
        .prepare(
          `SELECT i.inventory_count_id AS doc, i.product_id AS productId, p.name AS product,
      i.expected_quantity AS expectedQuantity, i.counted_quantity AS countedQuantity, i.difference
      FROM inventory_count_items i JOIN products p ON p.id = i.product_id ORDER BY i.id`,
        )
        .all(),
    );
  }
  const ledger = () => ({
    products: products(),
    warehouses: warehouses(),
    stock: stock(),
    sales: sales(),
    purchases: purchases(),
    finances: finances(),
    movements: db
      .prepare(
        `SELECT m.type,m.product_id AS productId,m.warehouse_id AS warehouseId,m.quantity,m.created_at AS createdAt,
      p.name AS product,p.sku,p.unit FROM movements m JOIN products p ON p.id=m.product_id`,
      )
      .all() as Array<Movement & { sku: string }>,
  });
  return { products, warehouses, stock, finances, sales, purchases, movements, transfers, counts, ledger };
}

function attach<T extends Record<string, unknown>>(rows: T[], items: Record<string, unknown>[]) {
  const groups = new Map<number, Record<string, unknown>[]>();
  for (const { doc, ...line } of items) {
    const key = Number(doc);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(line);
  }
  return rows.map((row) => ({ ...row, items: groups.get(Number(row.id)) ?? [] }));
}
