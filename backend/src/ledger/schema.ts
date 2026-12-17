type Parameter = string | number | null;
export interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...values: Parameter[]): Record<string, unknown> | undefined;
    all(...values: Parameter[]): Record<string, unknown>[];
    run(...values: Parameter[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
}

const movementSchema = `CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('receipt', 'sale', 'transfer', 'inventory','writeoff')),
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      quantity INTEGER NOT NULL,
      document TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`;

export function migrate(db: Sqlite) {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      auth_version INTEGER NOT NULL DEFAULT 0,
      role TEXT NOT NULL CHECK(role IN ('admin', 'director', 'accountant', 'manager', 'storekeeper')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'шт.',
      purchase_price REAL NOT NULL CHECK (purchase_price >= 0),
      sale_price REAL NOT NULL CHECK (sale_price >= 0),
      min_stock INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      responsible TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock (
      product_id INTEGER NOT NULL REFERENCES products(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      PRIMARY KEY (product_id, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('client', 'supplier')),
      name TEXT NOT NULL,
      inn TEXT,
      phone TEXT,
      email TEXT
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      client_id INTEGER REFERENCES partners(id),
      revision INTEGER NOT NULL DEFAULT 1,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'completed',
      total REAL NOT NULL CHECK(total >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES partners(id),
      revision INTEGER NOT NULL DEFAULT 1,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'received')),
      total REAL NOT NULL CHECK(total >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      price REAL NOT NULL CHECK(price >= 0)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      price REAL NOT NULL CHECK(price >= 0),
      discount REAL NOT NULL DEFAULT 0 CHECK(discount >= 0 AND discount <= 100)
    );

    CREATE TABLE IF NOT EXISTS sale_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id),
      amount REAL NOT NULL CHECK(amount > 0),
      method TEXT NOT NULL CHECK(method IN ('cash', 'card', 'transfer')),
      reference TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    ${movementSchema}

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      source_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      destination_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status = 'completed'),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK(source_warehouse_id <> destination_warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfer_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0)
    );

    CREATE TABLE IF NOT EXISTS inventory_counts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT NOT NULL UNIQUE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status = 'completed'),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inventory_count_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_count_id INTEGER NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      expected_quantity INTEGER NOT NULL CHECK(expected_quantity >= 0),
      counted_quantity INTEGER NOT NULL CHECK(counted_quantity >= 0),
      difference INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS finance_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
      category TEXT NOT NULL,
      amount REAL NOT NULL CHECK(amount > 0),
      description TEXT NOT NULL,
      document TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Older books have a CHECK constraint without write-offs. Rebuild only
  // that table, preserving ids, document numbers and original timestamps.
  if (
    !db
      .prepare("PRAGMA table_info(movements)")
      .all()
      .some((column) => column.name === "reason")
  ) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`ALTER TABLE movements RENAME TO movements_legacy;
        ${movementSchema}
        INSERT INTO movements(id,type,product_id,warehouse_id,quantity,document,created_at)
          SELECT id,type,product_id,warehouse_id,quantity,document,created_at FROM movements_legacy;
        DROP TABLE movements_legacy;
        COMMIT;`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const salesColumns = new Set(
    (db.prepare("PRAGMA table_info(sales)").all() as Array<{ name: string }>).map((column) => column.name),
  );
  if (!salesColumns.has("revision")) db.exec("ALTER TABLE sales ADD COLUMN revision INTEGER NOT NULL DEFAULT 1");
  if (
    !db
      .prepare("PRAGMA table_info(purchases)")
      .all()
      .some((column) => column.name === "revision")
  )
    db.exec("ALTER TABLE purchases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1");
  if (
    !db
      .prepare("PRAGMA table_info(users)")
      .all()
      .some((column) => column.name === "auth_version")
  )
    db.exec("ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0");
  if (!salesColumns.has("paid_amount"))
    db.exec("ALTER TABLE sales ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0 CHECK(paid_amount >= 0)");

  if (!salesColumns.has("completed_at")) {
    db.exec(`ALTER TABLE sales ADD COLUMN completed_at TEXT;
      UPDATE sales SET completed_at = COALESCE(
        (SELECT MIN(created_at) FROM movements WHERE type = 'sale' AND document = sales.number), created_at
      ) WHERE status = 'completed';`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS sale_items_by_document ON sale_items(sale_id);
    CREATE INDEX IF NOT EXISTS purchase_items_by_document ON purchase_items(purchase_id);
    CREATE INDEX IF NOT EXISTS sales_by_completion ON sales(completed_at);
    CREATE INDEX IF NOT EXISTS movements_by_date ON movements(created_at DESC, id DESC);
    INSERT OR IGNORE INTO categories (name)
    SELECT DISTINCT category FROM products WHERE active = 1 AND TRIM(category) <> '';
  `);
}
