import {
  ArrowRight,
  ArrowRightLeft,
  PackageMinus,
  PackagePlus,
  ClipboardList,
  Package,
  Pencil,
  Plus,
  ShieldCheck,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { Add, Badge, EntryActions, FilterSelect, SearchBox, Table } from "../components/Common";
import { Heading, WarehouseFilter } from "./Documents";
import {
  date,
  matches,
  money,
  movementNames,
  quantityAt,
  roleNames,
  roles,
  type Context,
  type Movement,
  type Product,
} from "../lib/ui";

function ProductName({ ctx, product }: { ctx: Context; product: Product }) {
  return (
    <button className="product" onClick={() => ctx.open({ type: "productInfo", id: product.id })}>
      <span className="tile neutral">
        <Package size={18} />
      </span>
      <span>
        {product.name}
        <small>{product.sku}</small>
      </span>
    </button>
  );
}
export function Catalog({ ctx }: { ctx: Context }) {
  const { query, status, category, tab } = ctx.filter;
  const manage = ctx.can("POST /products");
  const rows = ctx.data.products.filter(
    (p) =>
      matches(query, p.name, p.sku, p.category) &&
      (!category || p.category === category) &&
      (!status || (status === "low" ? p.stock <= p.min_stock : status === "zero" ? p.stock === 0 : p.stock > 0)),
  );
  return (
    <>
      <Heading title="Номенклатура" hint="Карточки товаров, цены и контроль запасов">
        {manage && (
          <Add
            ctx={ctx}
            type={ctx.data.categories.length ? "product" : "category"}
            label={ctx.data.categories.length ? "Добавить товар" : "Создать категорию"}
          />
        )}
      </Heading>
      {ctx.can("GET /categories") && (
        <div className="tabs">
          <button aria-pressed={!tab || tab === "products"} onClick={() => ctx.navigate("products")}>
            Товары
          </button>
          <button
            aria-pressed={tab === "categories"}
            onClick={() => ctx.navigate("products", { tab: "categories" })}
          >
            Категории
          </button>
          {ctx.can("GET /products/archive") && (
            <button aria-pressed={tab === "archive"} onClick={() => ctx.navigate("products", { tab: "archive" })}>
              Архив
            </button>
          )}
        </div>
      )}
      {tab === "archive" && ctx.can("GET /products/archive") ? (
        <Table
          key="archive"
          ctx={ctx}
          name="archive"
          title="Архив товаров"
          rows={ctx.data.archive.filter((p) => matches(query, p.sku, p.name, p.category))}
          tools={<SearchBox ctx={ctx} placeholder="Название или артикул" />}
          columns={[
            { label: "Артикул", value: (p) => p.sku },
            { label: "Товар", value: (p) => p.name },
            { label: "Категория", value: (p) => p.category },
          ]}
          actions={(p) => (
            <button
              className="secondary small"
              onClick={() =>
                ctx.open({
                  type: "confirm",
                  prompt: {
                    title: "Вернуть товар в каталог?",
                    detail: p.name + " · " + p.sku + ". Если категория была удалена, она восстановится.",
                    label: "Восстановить",
                    action: () =>
                      ctx.save("POST", "/products/" + p.id + "/restore", {}, "Товар восстановлен", "products"),
                  },
                })
              }
            >
              Восстановить
            </button>
          )}
        />
      ) : tab === "categories" && ctx.can("GET /categories") ? (
        <Table
          key="categories"
          ctx={ctx}
          name="categories"
          title="Категории"
          rows={ctx.data.categories.filter((c) => matches(query, c.name))}
          tools={
            <>
              <SearchBox ctx={ctx} placeholder="Поиск категории" />
              {manage && <Add ctx={ctx} type="category" label="Добавить категорию" />}
            </>
          }
          columns={[
            {
              label: "Название",
              value: (c) => c.name,
              display: (c) => (
                <button className="link" onClick={() => ctx.navigate("products", { category: c.name })}>
                  {c.name}
                </button>
              ),
            },
            {
              label: "Товаров",
              value: (c) => ctx.data.products.filter((p) => p.category === c.name).length,
              numeric: true,
            },
          ]}
          actions={
            manage
              ? (c) => (
                  <EntryActions
                    ctx={ctx}
                    type="category"
                    id={c.id}
                    name={c.name}
                    remove={ctx.can("DELETE /categories/:id") ? "/categories" : undefined}
                  />
                )
              : undefined
          }
        />
      ) : (
        <Table
          key="products"
          ctx={ctx}
          name="products"
          title="Товары"
          rows={rows}
          tools={
            <>
              <SearchBox ctx={ctx} placeholder="Название или артикул" />
              <FilterSelect
                label="Категория"
                value={category}
                onChange={(category) => ctx.setFilter({ category })}
                options={[
                  ["", "Все категории"],
                  ...[...new Set(ctx.data.products.map((p) => p.category))].map(
                    (name) => [name, name] as [string, string],
                  ),
                ]}
              />
              <FilterSelect
                label="Наличие"
                value={status}
                onChange={(status) => ctx.setFilter({ status })}
                options={[
                  ["", "Все остатки"],
                  ["low", "Низкий запас"],
                  ["zero", "Нет в наличии"],
                  ["available", "В наличии"],
                ]}
              />
            </>
          }
          columns={[
            { label: "Товар", value: (p) => p.name, display: (p) => <ProductName ctx={ctx} product={p} /> },
            { label: "Артикул", value: (p) => p.sku, csvOnly: true },
            { label: "Категория", value: (p) => p.category },
            {
              label: "Закупка, ₽",
              value: (p) => p.purchase_price,
              display: (p) => money(p.purchase_price),
              numeric: true,
            },
            {
              label: "Цена, ₽",
              value: (p) => p.sale_price,
              display: (p) => <b>{money(p.sale_price)}</b>,
              numeric: true,
            },
            {
              label: "Остаток",
              value: (p) => p.stock,
              display: (p) => (
                <span className="qty">
                  {p.stock} {p.unit} {p.stock <= p.min_stock && <Badge tone="amber">Мало</Badge>}
                </span>
              ),
              numeric: true,
            },
            { label: "Минимум", value: (p) => p.min_stock, numeric: true },
          ]}
          actions={
            manage
              ? (p) => (
                  <EntryActions
                    ctx={ctx}
                    type="product"
                    id={p.id}
                    name={p.name}
                    remove={ctx.can("DELETE /products/:id") ? "/products" : undefined}
                  />
                )
              : undefined
          }
          empty="Товары не найдены"
        />
      )}
    </>
  );
}

export function Partners({ ctx }: { ctx: Context }) {
  const { query, status } = ctx.filter;
  const rows = ctx.data.partners.filter(
    (p) => matches(query, p.name, p.inn, p.phone, p.email) && (!status || p.type === status),
  );
  return (
    <>
      <Heading title="Контрагенты" hint="Клиенты, поставщики и контакты">
        <Add ctx={ctx} type="partner" label="Добавить контрагента" />
      </Heading>
      <Table
        ctx={ctx}
        name="partners"
        title="Контрагенты"
        rows={rows}
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Название, телефон или ИНН" />
            <FilterSelect
              label="Тип контрагента"
              value={status}
              onChange={(status) => ctx.setFilter({ status })}
              options={[
                ["", "Все типы"],
                ["client", "Клиенты"],
                ["supplier", "Поставщики"],
              ]}
            />
          </>
        }
        columns={[
          {
            label: "Название",
            value: (p) => p.name,
            display: (p) => (
              <button className="link" onClick={() => ctx.open({ type: "partner", id: p.id })}>
                {p.name}
              </button>
            ),
          },
          {
            label: "Тип",
            value: (p) => (p.type === "client" ? "Клиент" : "Поставщик"),
            display: (p) =>
              p.type === "client" ? <Badge tone="blue">Клиент</Badge> : <Badge tone="purple">Поставщик</Badge>,
          },
          { label: "ИНН", value: (p) => p.inn },
          { label: "Телефон", value: (p) => p.phone },
          { label: "Почта", value: (p) => p.email },
        ]}
        actions={(p) => (
          <EntryActions
            ctx={ctx}
            type="partner"
            id={p.id}
            name={p.name}
            remove={ctx.can("DELETE /partners/:id") ? "/partners" : undefined}
          />
        )}
      />
    </>
  );
}

export function Employees({ ctx }: { ctx: Context }) {
  const personal = "company" in ctx.session && !ctx.session.company.protected;
  const { query, status } = ctx.filter;
  return (
    <>
      <Heading title="Сотрудники" hint="Роли и доступ к предприятию">
        {personal ? (
          <button className="primary" onClick={() => ctx.open({ type: "protect" })}>
            <ShieldCheck size={17} />
            Настроить вход
          </button>
        ) : (
          <Add ctx={ctx} type="employee" label="Добавить сотрудника" />
        )}
      </Heading>
      {personal && (
        <div className="hint">
          Для работы с сотрудниками сначала задайте почту и пароль администратора. После этого вход будет по
          паролю.
        </div>
      )}
      <Table
        ctx={ctx}
        name="employees"
        title="Команда"
        rows={ctx.data.employees.filter((e) => (!status || status === e.role) && matches(query, e.name, e.email))}
        tools={
          <>
            <SearchBox ctx={ctx} placeholder="Имя или почта" />
            <FilterSelect
              label="Роль"
              value={status}
              onChange={(status) => ctx.setFilter({ status })}
              options={[["", "Все роли"], ...roles.map((role) => [role, roleNames[role]] as [string, string])]}
            />
          </>
        }
        columns={[
          { label: "Имя", value: (e) => e.name },
          { label: "Почта", value: (e) => e.email },
          { label: "Роль", value: (e) => roleNames[e.role] },
          {
            label: "Доступ",
            value: (e) => (e.active ? "Активен" : "Отключён"),
            display: (e) => <Badge tone={e.active ? "green" : "gray"}>{e.active ? "Активен" : "Отключён"}</Badge>,
          },
          { label: "Создан", value: (e) => e.createdAt, display: (e) => date(e.createdAt) },
        ]}
        actions={(e) =>
          e.id === ctx.session.user.id ? (
            "Это вы"
          ) : (
            <button className="secondary small" onClick={() => ctx.open({ type: "employee", id: e.id })}>
              <Pencil size={14} />
              Изменить
            </button>
          )
        }
      />
    </>
  );
}

function MovementLink({ ctx, row }: { ctx: Context; row: Movement }) {
  const sale = row.type === "sale" && ctx.data.sales.find((doc) => doc.number === row.document);
  const purchase = row.type === "receipt" && ctx.data.purchases.find((doc) => doc.number === row.document);
  if (sale || purchase)
    return (
      <button
        className="link"
        onClick={() =>
          ctx.open(
            sale ? { type: "saleInfo", id: sale.id } : { type: "purchaseInfo", id: purchase ? purchase.id : 0 },
          )
        }
      >
        {row.document}
      </button>
    );
  if (row.type === "inventory" || row.type === "transfer")
    return (
      <button className="link" onClick={() => ctx.navigate("warehouse", { tab: row.type, query: row.document })}>
        {row.document}
      </button>
    );
  return <b>{row.document}</b>;
}

export function Movements({ ctx, preview = false }: { ctx: Context; preview?: boolean }) {
  const { warehouse, query, movement } = ctx.filter;
  const rows = preview
    ? ctx.data.movements.slice(0, 6)
    : ctx.data.movements.filter(
        (m) =>
          (!warehouse || m.warehouseId === Number(warehouse)) &&
          (!movement || m.type === movement) &&
          matches(query, m.document, m.product, m.warehouse, m.reason),
      );
  return (
    <Table
      ctx={ctx}
      rows={rows}
      name="movements"
      simple={preview}
      title={preview ? "Последние движения" : "Журнал движений"}
      tools={
        preview ? (
          <button className="text-button" onClick={() => ctx.navigate("warehouse", { tab: "journal" })}>
            Все движения <ArrowRight size={15} />
          </button>
        ) : (
          <>
            <SearchBox ctx={ctx} placeholder="Документ или товар" />
            <WarehouseFilter ctx={ctx} />
            <FilterSelect
              label="Вид движения"
              value={movement}
              onChange={(movement) => ctx.setFilter({ movement })}
              options={[["", "Все движения"], ...Object.entries(movementNames)]}
            />
          </>
        )
      }
      columns={[
        { label: "Документ", value: (m) => m.document, display: (m) => <MovementLink ctx={ctx} row={m} /> },
        {
          label: "Операция",
          value: (m) => movementNames[m.type],
          display: (m) => (
            <Badge
              tone={
                m.type === "writeoff"
                  ? "red"
                  : m.type === "sale"
                    ? "blue"
                    : m.type === "transfer"
                      ? "purple"
                      : m.type === "inventory"
                        ? "amber"
                        : "green"
              }
            >
              {movementNames[m.type]}
            </Badge>
          ),
        },
        { label: "Товар", value: (m) => m.product },
        { label: "Склад", value: (m) => m.warehouse },
        {
          label: "Количество",
          value: (m) => m.quantity,
          numeric: true,
          display: (m) => (
            <b className={m.quantity > 0 ? "positive" : "negative"}>
              {m.quantity > 0 && "+"}
              {m.quantity} {m.unit}
            </b>
          ),
        },
        ...(!preview ? [{ label: "Причина списания", value: (m: Movement) => m.reason ?? "" }] : []),
        { label: "Дата", value: (m) => m.createdAt, display: (m) => date(m.createdAt) },
      ]}
      empty="Складских движений пока нет"
    />
  );
}

export function Warehouse({ ctx }: { ctx: Context }) {
  const { stock, products, warehouses, transfers, inventories } = ctx.data;
  const { query, warehouse, tab = "balances" } = ctx.filter;
  const selected = warehouses.filter((w) => !warehouse || w.id === Number(warehouse));
  const manage = ctx.can("POST /warehouses");
  return (
    <>
      <Heading title="Склад" hint="Остатки, перемещения и пересчёт">
        {ctx.can("POST /purchases/:id/receive") && (
          <button className="secondary" onClick={() => ctx.navigate("purchases", { status: "draft", warehouse })}>
            <PackagePlus size={17} />
            Приход
          </button>
        )}
        {manage && (
          <>
            <button
              className="secondary"
              onClick={() => ctx.open({ type: "writeoff", warehouseId: Number(warehouse) || undefined })}
            >
              <PackageMinus size={17} />
              Списание
            </button>
            <button
              className="secondary"
              onClick={() => ctx.open({ type: "inventory", warehouseId: Number(warehouse) || undefined })}
            >
              <ClipboardList size={17} />
              Инвентаризация
            </button>
            <button
              className="primary"
              onClick={() => ctx.open({ type: "transfer", warehouseId: Number(warehouse) || undefined })}
            >
              <ArrowRightLeft size={17} />
              Перемещение
            </button>
          </>
        )}
      </Heading>
      <div className="depots">
        {warehouses.map((w) => {
          const rows = stock.filter((r) => r.warehouseId === w.id);
          return (
            <article className={"panel depot" + (Number(warehouse) === w.id ? " chosen" : "")} key={w.id}>
              <button
                aria-pressed={Number(warehouse) === w.id}
                onClick={() => ctx.setFilter({ warehouse: Number(warehouse) === w.id ? "" : String(w.id) })}
              >
                <span>
                  <WarehouseIcon size={17} />
                  {w.name}
                </span>
                <strong>{rows.reduce((sum, r) => sum + r.quantity, 0)} ед.</strong>
                <small>{money(rows.reduce((sum, r) => sum + r.quantity * r.purchasePrice, 0))} по закупке</small>
              </button>
              {manage && (
                <EntryActions
                  ctx={ctx}
                  type="warehouse"
                  name={w.name}
                  id={w.id}
                  remove={ctx.can("DELETE /warehouses/:id") ? "/warehouses" : undefined}
                />
              )}
            </article>
          );
        })}
        {manage && (
          <button className="new-depot" onClick={() => ctx.open({ type: "warehouse" })}>
            <Plus size={18} />
            Добавить склад
          </button>
        )}
      </div>
      <div className="tabs">
        {[
          ["balances", "Остатки"],
          ["journal", "Журнал движений"],
          ["transfer", "Перемещения"],
          ["inventory", "Инвентаризации"],
        ].map(([value, label]) => (
          <button
            key={value}
            aria-pressed={tab === value}
            onClick={() => ctx.navigate("warehouse", { tab: value, warehouse })}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "balances" && (
        <Table
          ctx={ctx}
          key={tab}
          name="stock"
          title="Остатки"
          rows={products.filter((p) => matches(query, p.name, p.sku, p.category))}
          tools={
            <>
              <SearchBox ctx={ctx} placeholder="Товар или артикул" />
              <WarehouseFilter ctx={ctx} />
            </>
          }
          columns={[
            { label: "Товар", value: (p) => p.name, display: (p) => <ProductName ctx={ctx} product={p} /> },
            ...selected.map((w) => ({
              label: w.name,
              value: (p: Product) => quantityAt(ctx.data, p.id, w.id),
              numeric: true,
            })),
            {
              label: "Все склады",
              value: (p) => p.stock,
              numeric: true,
              display: (p) => (
                <b>
                  {p.stock} {p.unit}
                </b>
              ),
            },
            { label: "Минимум", value: (p) => p.min_stock, numeric: true },
          ]}
        />
      )}
      {tab === "journal" && <Movements ctx={ctx} />}

      {tab === "transfer" && (
        <Table
          ctx={ctx}
          key={tab}
          name="transfers"
          title="Перемещения"
          rows={transfers.filter(
            (t) =>
              (!warehouse || [t.sourceWarehouseId, t.destinationWarehouseId].includes(Number(warehouse))) &&
              matches(
                query,
                t.number,
                t.sourceWarehouse,
                t.destinationWarehouse,
                ...t.items.map((i) => i.product),
              ),
          )}
          tools={
            <>
              <SearchBox ctx={ctx} placeholder="Номер или товар" />
              <WarehouseFilter ctx={ctx} />
            </>
          }
          columns={[
            { label: "Номер", value: (t) => t.number },
            { label: "Откуда", value: (t) => t.sourceWarehouse },
            { label: "Куда", value: (t) => t.destinationWarehouse },
            { label: "Товары", value: (t) => t.items.map((i) => i.product + " × " + i.quantity).join(", ") },
            { label: "Дата", value: (t) => t.createdAt, display: (t) => date(t.createdAt) },
          ]}
        />
      )}
      {tab === "inventory" && (
        <Table
          ctx={ctx}
          key={tab}
          name="inventory"
          title="Результаты сверки"
          rows={inventories
            .flatMap((t) => t.items.map((i) => ({ ...t, ...i, id: t.id + "-" + i.productId })))
            .filter(
              (t) =>
                (!warehouse || t.warehouseId === Number(warehouse)) &&
                matches(query, t.number, t.warehouse, t.product),
            )}
          tools={
            <>
              <SearchBox ctx={ctx} placeholder="Номер или товар" />
              <WarehouseFilter ctx={ctx} />
            </>
          }
          columns={[
            { label: "Номер", value: (t) => t.number },
            { label: "Склад", value: (t) => t.warehouse },
            { label: "Товар", value: (t) => t.product },
            { label: "По учёту", value: (t) => t.expectedQuantity, numeric: true },
            { label: "Факт", value: (t) => t.countedQuantity, numeric: true },
            { label: "Разница", value: (t) => t.difference, numeric: true },
            { label: "Дата", value: (t) => t.createdAt, display: (t) => date(t.createdAt) },
          ]}
        />
      )}
    </>
  );
}
