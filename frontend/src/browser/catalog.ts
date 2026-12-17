import type { Sqlite } from "../../../backend/src/ledger/schema";
import { execute, parseOperation } from "../../../backend/src/ledger/contract";
import { sqliteHandlers } from "../../../backend/src/ledger/sqlite";
import type { User } from "../../../backend/src/ledger/model";

// A first book is disposable sample content. Only documents are created;
// charts, balances, notifications and payments always come from the ledger.
export function fillExample(db: Sqlite, actor: User) {
  const handlers = sqliteHandlers(db);
  function post(path: string, data = {}) {
    return execute(handlers, parseOperation("POST", path, actor.role, data), actor) as {
      id: number;
      number: string;
    };
  }
  const warehouses = ["Основной склад", "Торговый зал"].map(
    (name, i) =>
      post("/warehouses", {
        name,
        address: i ? "Зал выдачи" : "Корпус А",
        responsible: i ? "Менеджер" : "Кладовщик",
      }).id,
  );
  const clients = ["Розничный покупатель", "Студия «Спектр»", "Бюро «Линия»", "Мастерская «Штрих»"].map(
    (name) => post("/partners", { name, type: "client" }).id,
  );
  const supplierId = post("/partners", { name: "Поставщик «Горизонт»", type: "supplier" }).id;
  const categories = ["Электроника", "Аксессуары", "Мебель", "Освещение"];
  categories.forEach((name) => post("/categories", { name }));
  const items: [string, string, number, number, number, number, number][] = [
    ["MN-24", "Монитор 24″ IPS", 0, 11500, 16490, 6, 32],
    ["KB-12", "Клавиатура Mini", 1, 1800, 2990, 10, 41],
    ["MS-31", "Мышь беспроводная", 1, 1150, 1990, 15, 58],
    ["CH-01", "Кресло офисное", 2, 7900, 12900, 5, 23],
    ["CB-15", "Кабель USB-C", 1, 320, 690, 18, 60],
    ["LT-04", "Лампа настольная", 3, 1440, 2490, 8, 24],
    ["HB-08", "Док-станция USB-C", 1, 3890, 5990, 10, 6],
    ["HP-09", "Гарнитура Studio", 0, 3200, 4890, 5, 21],
  ];
  const products = items.map(([sku, name, category, purchase_price, sale_price, min_stock, quantity]) => ({
    productId: post("/products", {
      sku,
      name,
      category: categories[category],
      purchase_price,
      sale_price,
      min_stock,
    }).id,
    quantity,
    price: purchase_price,
    sale_price,
  }));
  function stamp(ago: number, hour: number) {
    const now = new Date();
    const date = new Date(now);
    date.setDate(now.getDate() - ago);
    date.setHours(hour, 15, 0, 0);
    return new Date(Math.min(+now - 60_000, +date)).toISOString().slice(0, 19).replace("T", " ");
  }
  function purchase(warehouseId: number, ago: number, quantity: (i: number) => number) {
    const doc = post("/purchases", {
      supplierId,
      warehouseId,
      items: products.map((p, i) => ({ productId: p.productId, price: p.price, quantity: quantity(i) })),
    });
    post(`/purchases/${doc.id}/receive`);
    const created = stamp(ago, 8);
    db.prepare("UPDATE purchases SET created_at=?,received_at=? WHERE id=?").run(created, created, doc.id);
    db.prepare("UPDATE movements SET created_at=? WHERE document=?").run(created, doc.number);
  }
  purchase(warehouses[0], 15, (i) => products[i].quantity);
  purchase(warehouses[1], 10, (i) => (i === 6 ? 1 : 4));
  purchase(warehouses[0], 3, (i) => (i === 6 ? 1 : 3));
  const history = [
    [0, 1, 2, 3],
    [3, 2, 4, 5],
    [2, 5, 1, 2],
    [0, 2, 5, 1],
    [1, 2, 7, 2],
    [0, 1, 4, 4],
    [3, 3, 2, 2],
    [1, 3, 5, 4],
    [7, 2, 0, 1],
    [3, 3, 1, 2],
    [2, 4, 5, 2],
    [0, 3, 3, 1],
    [7, 4, 1, 4],
    [0, 2, 5, 3],
    [2, 3, 4, 6],
  ];
  history.forEach(([a, first, b, second], i) => {
    const ago = history.length - i - 1;
    const gross = products[a].sale_price * first + products[b].sale_price * second;
    const doc = post("/sales", {
      clientId: clients[i % clients.length],
      warehouseId: warehouses[0],
      paymentMethod: i % 2 ? "card" : "transfer",
      initialPayment: ago === 1 ? 12000 : ago === 4 ? 0 : gross,
      items: [
        { productId: products[a].productId, quantity: first },
        { productId: products[b].productId, quantity: second },
      ],
    });
    const created = stamp(ago, 10 + (i % 6));
    db.prepare("UPDATE sales SET created_at=?,completed_at=? WHERE id=?").run(created, created, doc.id);
    db.prepare("UPDATE sale_payments SET created_at=? WHERE sale_id=?").run(created, doc.id);
    db.prepare("UPDATE finance_operations SET created_at=? WHERE document=?").run(created, doc.number);
    db.prepare("UPDATE movements SET created_at=? WHERE document=?").run(created, doc.number);
  });
  const expense = post("/finances", { category: "Логистика", description: "Доставка партии", amount: 3600 });
  db.prepare("UPDATE finance_operations SET created_at=? WHERE id=?").run(stamp(3, 12), expense.id);
  post("/purchases", {
    supplierId,
    warehouseId: warehouses[0],
    items: [{ productId: products[6].productId, price: products[6].price, quantity: 12 }],
  });
}
