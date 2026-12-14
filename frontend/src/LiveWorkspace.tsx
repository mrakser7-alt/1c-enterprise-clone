import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownLeft, ArrowRightLeft, ArrowUpRight, BarChart3, Boxes, Check, CircleDollarSign,
  ClipboardList, Download, FileText, LayoutDashboard, LogOut, Package, Plus, Search,
  ShoppingCart, Truck, Users, Warehouse as WarehouseIcon, X
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ApiError, apiRequest, clearSession, login, readSession, roleNames, type Role, type Session } from "./lib/client";
import type { Dashboard, Finance, Movement, Product } from "./lib/data";

type Page = "dashboard" | "products" | "warehouse" | "sales" | "purchases" | "finance" | "reports" | "partners" | "employees";
type Warehouse = { id: number; name: string; address: string; responsible: string };
type Partner = { id: number; type: "client" | "supplier"; name: string; inn: string; phone: string; email: string };
type Employee = { id: number; name: string; email: string; role: Role; active: boolean; createdAt: string };
type StockRow = { productId: number; sku: string; name: string; category: string; warehouseId: number; warehouse: string; quantity: number; minStock: number; purchasePrice: number };
type Sale = { id: number; number: string; clientId: number; client: string; warehouseId: number; warehouse: string; status: "draft" | "completed"; total: number; paidAmount: number; debt: number; paymentStatus: "paid" | "partially_paid" | "unpaid"; createdAt: string };
type Purchase = { id: number; number: string; supplierId: number; supplier: string; warehouseId: number; warehouse: string; status: "draft" | "received"; total: number; createdAt: string; items: Array<{ productId: number; product: string; quantity: number; price: number }> };
type Report = { period: { from: string; to: string }; summary: { salesCount: number; revenue: number; received: number; debt: number; averageCheck: number }; revenueByDay: Array<{ day: string; revenue: number; received: number; salesCount: number }>; stockSummary: { units: number; purchaseValue: number; lowStockCount: number; productCount: number }; stockByWarehouse: Array<{ warehouseId: number; warehouse: string; productCount: number; units: number; purchaseValue: number }>; popularProducts: Array<{ productId: number; sku: string; name: string; quantitySold: number; revenue: number; salesCount: number }> };
type WorkspaceData = { dashboard: Dashboard | null; products: Product[]; warehouses: Warehouse[]; categories: Array<{ id: number; name: string }>; partners: Partner[]; employees: Employee[]; stock: StockRow[]; movements: Movement[]; sales: Sale[]; purchases: Purchase[]; finances: Finance[]; report: Report | null };

const emptyData: WorkspaceData = { dashboard: null, products: [], warehouses: [], categories: [], partners: [], employees: [], stock: [], movements: [], sales: [], purchases: [], finances: [], report: null };
const currentMonthPeriod = () => {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { from: `${today.slice(0, 7)}-01`, to: today };
};
const money = (amount: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(amount);
const dates = (value: string) => new Date(value.replace(" ", "T")).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" });
const roles: Role[] = ["admin", "director", "accountant", "manager", "storekeeper"];

const navigation: Array<{ title: string; items: Array<{ id: Page; label: string; icon: typeof LayoutDashboard; access: Role[] }> }> = [
  { title: "Главное", items: [
    { id: "dashboard", label: "Обзор", icon: LayoutDashboard, access: ["admin", "director", "accountant", "manager"] },
    { id: "products", label: "Номенклатура", icon: Package, access: roles },
    { id: "warehouse", label: "Склад", icon: WarehouseIcon, access: ["admin", "director", "manager", "storekeeper"] }
  ] },
  { title: "Операции", items: [
    { id: "sales", label: "Продажи", icon: ShoppingCart, access: ["admin", "director", "manager", "accountant"] },
    { id: "purchases", label: "Закупки", icon: Truck, access: roles },
    { id: "finance", label: "Финансы", icon: CircleDollarSign, access: ["admin", "director", "accountant"] }
  ] },
  { title: "Аналитика", items: [
    { id: "reports", label: "Отчёты", icon: BarChart3, access: ["admin", "director", "accountant", "manager"] },
    { id: "partners", label: "Контрагенты", icon: Users, access: ["admin", "director", "accountant", "manager"] },
    { id: "employees", label: "Сотрудники", icon: Users, access: ["admin"] }
  ] }
];

function LiveWorkspace() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  const [page, setPage] = useState<Page>("dashboard");
  const [data, setData] = useState<WorkspaceData>(emptyData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [reportPeriod, setReportPeriod] = useState(currentMonthPeriod);
  const [reportDraft, setReportDraft] = useState(currentMonthPeriod);
  const [modal, setModal] = useState<{ type: string; id?: number } | null>(null);
  const refreshSequence = useRef(0);

  const logout = useCallback(() => { refreshSequence.current++; clearSession(); setSession(null); setData(emptyData); setPage("dashboard"); }, []);
  const refresh = useCallback(async () => {
    if (!session) return;
    const sequence = ++refreshSequence.current;
    setLoading(true);
    setError("");
    const role = session.user.role;
    const tasks: Array<[keyof WorkspaceData, Promise<unknown>]> = [
      ["products", apiRequest<Product[]>("/products")],
      ["warehouses", apiRequest<Warehouse[]>("/warehouses")],
      ["purchases", apiRequest<Purchase[]>("/purchases")]
    ];
    if (role !== "accountant") {
      tasks.push(["stock", apiRequest<StockRow[]>("/stock")]);
      tasks.push(["movements", apiRequest<{ items: Movement[]; total: number }>("/movements?limit=100").then((value) => value.items)]);
    }
    if (role !== "storekeeper") {
      tasks.push(["partners", apiRequest<Partner[]>("/partners")]);
      tasks.push(["sales", apiRequest<Sale[]>("/sales")]);
    }
    if (["admin", "director", "accountant"].includes(role)) tasks.push(["finances", apiRequest<Finance[]>("/finances")]);
    if (["admin", "director", "manager", "storekeeper"].includes(role)) tasks.push(["categories", apiRequest<Array<{ id: number; name: string }>>("/categories")]);
    if (["admin", "director", "accountant", "manager"].includes(role)) {
      tasks.push(["dashboard", apiRequest<Dashboard>("/dashboard")]);
      const params = new URLSearchParams(reportPeriod);
      tasks.push(["report", apiRequest<Report>(`/reports?${params.toString()}`)]);
    }
    if (role === "admin") tasks.push(["employees", apiRequest<Employee[]>("/auth/users")]);
    const results = await Promise.allSettled(tasks.map(([, task]) => task));
    if (sequence !== refreshSequence.current) return;
    if (results.some((result) => result.status === "rejected" && result.reason instanceof ApiError && result.reason.status === 401)) {
      setLoading(false);
      return;
    }
    setData((current) => {
      const next = { ...current };
      results.forEach((result, index) => {
        if (result.status === "fulfilled") Object.assign(next, { [tasks[index][0]]: result.value });
      });
      return next;
    });
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") setError(failure.reason instanceof Error ? failure.reason.message : "Не удалось загрузить часть данных");
    setLoading(false);
  }, [session, reportPeriod]);

  useEffect(() => {
    if (!session) return;
    apiRequest<{ userId: number; email: string; role: Role }>("/auth/me").then((user) => {
      if (user.userId !== session.user.id || user.role !== session.user.role) logout();
    }).catch(() => undefined);
    void refresh();
  }, [session, refresh, logout]);

  useEffect(() => {
    const expire = () => { setSession(null); setData(emptyData); };
    window.addEventListener("pulse:session-expired", expire);
    return () => window.removeEventListener("pulse:session-expired", expire);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const flash = (message: string) => { setNotice(message); setError(""); };
  const run = async (action: () => Promise<unknown>, message: string) => {
    try { await action(); setModal(null); await refresh(); flash(message); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Операция не выполнена"); }
  };

  if (!session) return <Login onLogin={(next) => { setSession(next); setPage(next.user.role === "storekeeper" ? "warehouse" : "dashboard"); }} />;

  const allowedNavigation = navigation.map((group) => ({ ...group, items: group.items.filter((item) => item.access.includes(session.user.role)) })).filter((group) => group.items.length);
  const currentTitle = navigation.flatMap((group) => group.items).find((item) => item.id === page)?.label ?? "Обзор";
  const filteredProducts = data.products.filter((product) => `${product.name} ${product.sku} ${product.category}`.toLowerCase().includes(query.toLowerCase()));
  const selectPage = (next: Page) => { setPage(next); setQuery(""); setError(""); };
  const primaryActions: Partial<Record<Page, { label: string; type: string; access: Role[] }>> = {
    products: { label: "Добавить товар", type: "product", access: ["admin", "director", "manager"] },
    warehouse: { label: "Перемещение", type: "transfer", access: ["admin", "director", "storekeeper"] },
    sales: { label: "Новая продажа", type: "sale", access: ["admin", "director", "manager"] },
    purchases: { label: "Новая закупка", type: "purchase", access: ["admin", "director", "manager", "accountant"] },
    partners: { label: "Контрагент", type: "partner", access: ["admin", "director", "manager", "accountant"] },
    employees: { label: "Сотрудник", type: "employee", access: ["admin"] }
  };
  const primaryAction = primaryActions[page];

  return <div className="app-shell live-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">П</div><div><strong>Пульс</strong><span>УЧЁТ ПРЕДПРИЯТИЯ</span></div></div>
      <nav>{allowedNavigation.map((group) => <div className="nav-group" key={group.title}><p>{group.title}</p>{group.items.map(({ id, label, icon: Icon }) => <button className={page === id ? "active" : ""} onClick={() => selectPage(id)} key={id}><Icon size={19} strokeWidth={1.8} /><span>{label}</span></button>)}</div>)}</nav>
      <div className="sidebar-foot"><a className="docs-link" href="https://mrakser7-alt.github.io/1c-enterprise-clone/api/" target="_blank" rel="noreferrer"><FileText size={17} /> Документация API</a><div className="user"><div className="avatar">{session.user.name.slice(0, 1).toUpperCase()}</div><div><strong>{session.user.name}</strong><span>{roleNames[session.user.role]}</span></div><button className="live-icon-action" aria-label="Выйти" title="Выйти" onClick={logout}><LogOut size={15} /></button></div></div>
    </aside>
    <main>
      <header className="topbar"><div className="global-search"><Search size={18} /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage("products"); }} placeholder="Найти товар в каталоге" /></div><div className="top-actions"><span className="live-server-status"><i /> Рабочий режим</span><button className="round-avatar" onClick={logout} title="Выйти">{session.user.name.slice(0, 1).toUpperCase()}</button></div></header>
      <div className="content">
        <div className="page-head"><div><span>{roleNames[session.user.role]}</span><h1>{currentTitle}</h1><p>Данные загружаются из базы предприятия</p></div><div className="head-actions"><button className="secondary" onClick={() => exportCurrent(page, data)}><Download size={17} /> Экспорт CSV</button>{primaryAction?.access.includes(session.user.role) && <button className="primary" onClick={() => setModal({ type: primaryAction.type })}><Plus size={18} /> {primaryAction.label}</button>}</div></div>
        {error && <div className="live-alert" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Закрыть сообщение"><X size={15} /></button></div>}
        {loading && <div className="live-loading"><span /> Обновляем данные…</div>}
        {page === "dashboard" && <DashboardPage dashboard={data.dashboard} products={data.products} movements={data.movements} setPage={selectPage} />}
        {page === "products" && <ProductsPage products={filteredProducts} categories={data.categories} canManage={["admin", "director", "manager"].includes(session.user.role)} canArchive={["admin", "director"].includes(session.user.role)} onEdit={(id) => setModal({ type: "product", id })} onDelete={(id) => window.confirm("Архивировать этот товар?") && void run(() => apiRequest(`/products/${id}`, { method: "DELETE" }), "Товар перенесён в архив")} onAdd={() => setModal({ type: "product" })} onCategories={() => setModal({ type: "category" })} onEditCategory={(id) => setModal({ type: "category", id })} onDeleteCategory={(id) => window.confirm("Удалить категорию? Можно удалить только категорию без товаров.") && void run(() => apiRequest(`/categories/${id}`, { method: "DELETE" }), "Категория удалена")} canDeleteCategory={session.user.role === "admin"} />}
        {page === "warehouse" && <WarehousePage products={filteredProducts} warehouses={data.warehouses} stock={data.stock} movements={data.movements} canManage={["admin", "director", "storekeeper"].includes(session.user.role)} canDelete={session.user.role === "admin"} canTransfer={["admin", "director", "storekeeper"].includes(session.user.role)} onTransfer={() => setModal({ type: "transfer" })} onInventory={() => setModal({ type: "inventory" })} onWarehouse={() => setModal({ type: "warehouse" })} onEditWarehouse={(id) => setModal({ type: "warehouse", id })} onDeleteWarehouse={(id) => window.confirm("Удалить склад? На складе не должно быть связанных документов.") && void run(() => apiRequest(`/warehouses/${id}`, { method: "DELETE" }), "Склад удалён")} />}
        {page === "sales" && <SalesPage sales={data.sales} canCreate={["admin", "director", "manager"].includes(session.user.role)} canComplete={["admin", "director", "manager"].includes(session.user.role)} onAdd={() => setModal({ type: "sale" })} onComplete={(id) => void run(() => apiRequest(`/sales/${id}/complete`, { method: "POST", body: {} }), "Продажа проведена, остаток списан")} onPay={(id) => setModal({ type: "payment", id })} />}
        {page === "purchases" && <PurchasesPage purchases={data.purchases} canCreate={["admin", "director", "manager", "accountant"].includes(session.user.role)} canReceive={["admin", "director", "manager", "storekeeper"].includes(session.user.role)} onAdd={() => setModal({ type: "purchase" })} onReceive={(id) => void run(() => apiRequest(`/purchases/${id}/receive`, { method: "POST", body: {} }), "Поступление проведено, остатки обновлены")} />}
        {page === "finance" && <FinancePage finances={data.finances} onAdd={() => setModal({ type: "expense" })} />}
        {page === "reports" && <ReportsPage report={data.report} period={reportDraft} loading={loading} onPeriodChange={setReportDraft} onApply={() => { if (reportDraft.from > reportDraft.to) { setError("Начало периода не может быть позже его окончания"); return; } setError(""); setReportPeriod(reportDraft); }} />}
        {page === "partners" && <PartnersPage partners={data.partners} canEdit={true} canDelete={["admin", "director"].includes(session.user.role)} onAdd={() => setModal({ type: "partner" })} onEdit={(id) => setModal({ type: "partner", id })} onDelete={(id) => window.confirm("Удалить контрагента?") && void run(() => apiRequest(`/partners/${id}`, { method: "DELETE" }), "Контрагент удалён")} />}
        {page === "employees" && <EmployeesPage employees={data.employees} onAdd={() => setModal({ type: "employee" })} />}
      </div>
    </main>
    {modal && <WorkspaceModal key={`${modal.type}-${modal.id ?? "new"}`} type={modal.type} id={modal.id} data={data} onClose={() => setModal(null)} onSubmit={run} />}
    {notice && <div className="toast"><Check size={18} />{notice}</div>}
  </div>;
}

function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setPending(true); setError("");
    try { onLogin(await login(email.trim(), password)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось войти"); }
    finally { setPending(false); }
  };
  return <div className="live-login-wrap"><form className="live-login" onSubmit={submit}><div className="brand-mark">П</div><span className="live-kicker">ПУЛЬС · УЧЁТ ПРЕДПРИЯТИЯ</span><h1>Вход в систему</h1><p>Используйте учётную запись, созданную администратором.</p><label>Email<input type="email" autoComplete="username" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Пароль<input type="password" autoComplete="current-password" required maxLength={200} value={password} onChange={(event) => setPassword(event.target.value)} /></label>{error && <div className="live-alert" role="alert">{error}</div>}<button className="primary" disabled={pending}>{pending ? "Проверяем…" : "Войти"}</button><small>Публичная витрина доступна по адресу GitHub Pages. В рабочем режиме изменения сохраняются в базе.</small></form></div>;
}

function DashboardPage({ dashboard, products, movements, setPage }: { dashboard: Dashboard | null; products: Product[]; movements: Movement[]; setPage: (page: Page) => void }) {
  if (!dashboard) return <EmptyState title="Для обзора нужна роль с доступом к отчётам" />;
  return <><section className="metrics-grid"><Metric label="Выручка за месяц" value={money(dashboard.metrics.revenue)} detail="поступления по продажам" icon={ArrowUpRight} /><Metric label="Доходы минус расходы" value={money(dashboard.metrics.profit)} detail="денежный результат" icon={CircleDollarSign} /><Metric label="Стоимость запасов" value={money(dashboard.metrics.stockValue)} detail="по закупочной цене" icon={Boxes} /><Metric label="Ниже минимума" value={`${dashboard.metrics.lowStock} поз.`} detail="требуют внимания" icon={Package} /></section><section className="dashboard-grid"><article className="panel chart-panel"><div className="panel-head"><div><h2>Продажи за 7 дней</h2><p>По данным проведённых операций</p></div></div><div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={dashboard.salesByDay}><CartesianGrid stroke="#eceee9" vertical={false} /><XAxis dataKey="day" axisLine={false} tickLine={false} /><YAxis axisLine={false} tickLine={false} /><Tooltip formatter={(value) => money(Number(value))} /><Area type="monotone" dataKey="value" stroke="#58731b" fill="#dfff9b" /></AreaChart></ResponsiveContainer></div></article><article className="panel attention-panel"><div className="panel-head"><div><h2>Низкий остаток</h2><p>Товары на уровне минимума</p></div></div>{products.filter((product) => product.stock <= product.min_stock).slice(0, 6).map((product) => <div className="attention-item" key={product.id}><div className="attention-icon warn"><Package size={18} /></div><div><strong>{product.name}</strong><span>{product.stock} {product.unit} · минимум {product.min_stock}</span></div></div>)}{products.every((product) => product.stock > product.min_stock) && <p className="live-empty-inline">Все товары выше минимального остатка.</p>}<button className="view-all" onClick={() => setPage("products")}>Открыть номенклатуру</button></article></section><section className="panel table-panel"><div className="panel-head"><div><h2>Последние складские движения</h2><p>Операции из журнала учёта</p></div><button onClick={() => setPage("warehouse")}>Перейти на склад</button></div><MovementTable movements={movements.slice(0, 8)} /></section></>;
}

function Metric({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof ArrowUpRight }) { return <article className="metric-card"><div className="metric-icon lime"><Icon size={20} /></div><div className="metric-label">{label}</div><strong>{value}</strong><div className="metric-detail">{detail}</div></article>; }

function ProductsPage({ products, categories, canManage, canArchive, canDeleteCategory, onEdit, onDelete, onAdd, onCategories, onEditCategory, onDeleteCategory }: { products: Product[]; categories: Array<{ id: number; name: string }>; canManage: boolean; canArchive: boolean; canDeleteCategory: boolean; onEdit: (id: number) => void; onDelete: (id: number) => void; onAdd: () => void; onCategories: () => void; onEditCategory: (id: number) => void; onDeleteCategory: (id: number) => void }) {
  return <><section className="panel table-panel"><div className="table-toolbar"><span className="live-count">{products.length} товаров в каталоге</span>{canManage && <button className="secondary" onClick={onCategories}>Категории · {categories.length}</button>}{canManage && <button className="primary" onClick={onAdd}><Plus size={16} /> Добавить товар</button>}</div><div className="table-scroll"><table><thead><tr><th>Товар</th><th>Категория</th><th>Закупка</th><th>Продажа</th><th>Остаток</th>{canManage && <th>Действия</th>}</tr></thead><tbody>{products.map((product) => <tr key={product.id}><td><div className="product-cell"><div className="product-thumb"><Package size={17} /></div><div><strong>{product.name}</strong><span>{product.sku}</span></div></div></td><td>{product.category}</td><td>{money(product.purchase_price)}</td><td><strong>{money(product.sale_price)}</strong></td><td>{product.stock} {product.unit} {product.stock <= product.min_stock && <Status>Низкий запас</Status>}</td>{canManage && <td><RowActions onEdit={() => onEdit(product.id)} onDelete={canArchive ? () => onDelete(product.id) : undefined} /></td>}</tr>)}</tbody></table>{products.length === 0 && <EmptyState title="Товары не найдены" />}</div></section>{canManage && <section className="panel category-panel"><div className="panel-head"><div><h2>Категории</h2><p>Справочник для карточек номенклатуры</p></div><button className="secondary" onClick={onCategories}><Plus size={15} /> Добавить</button></div><div className="category-list">{categories.map((category) => <div key={category.id}><strong>{category.name}</strong><RowActions onEdit={() => onEditCategory(category.id)} onDelete={canDeleteCategory ? () => onDeleteCategory(category.id) : undefined} /></div>)}{categories.length === 0 && <p className="live-empty-inline">Добавьте первую категорию.</p>}</div></section>}</>;
}

function WarehousePage({ products, warehouses, stock, movements, canManage, canDelete, canTransfer, onTransfer, onInventory, onWarehouse, onEditWarehouse, onDeleteWarehouse }: { products: Product[]; warehouses: Warehouse[]; stock: StockRow[]; movements: Movement[]; canManage: boolean; canDelete: boolean; canTransfer: boolean; onTransfer: () => void; onInventory: () => void; onWarehouse: () => void; onEditWarehouse: (id: number) => void; onDeleteWarehouse: (id: number) => void }) {
  return <><section className="warehouse-cards">{warehouses.map((warehouse) => { const rows = stock.filter((row) => row.warehouseId === warehouse.id); const units = rows.reduce((sum, row) => sum + row.quantity, 0); const value = rows.reduce((sum, row) => sum + row.quantity * row.purchasePrice, 0); return <article key={warehouse.id}><WarehouseIcon /><div><span>{warehouse.name}</span><strong>{units} шт.</strong><small>{money(value)} по закупочной цене</small>{canManage && <div className="live-card-actions"><button onClick={() => onEditWarehouse(warehouse.id)}>Изменить</button>{canDelete && <button className="live-danger" onClick={() => onDeleteWarehouse(warehouse.id)}>Удалить</button>}</div>}</div></article>; })}{canManage && <button className="warehouse-add" onClick={onWarehouse}><Plus size={18} /> Добавить склад</button>}</section><section className="panel table-panel"><div className="table-toolbar"><span className="live-count">Состояние остатков по складам</span>{canTransfer && <button className="secondary" onClick={onInventory}><ClipboardList size={15} /> Инвентаризация</button>}{canTransfer && <button className="primary" onClick={onTransfer}><ArrowRightLeft size={15} /> Перемещение</button>}</div><div className="table-scroll"><table><thead><tr><th>Товар</th>{warehouses.map((warehouse) => <th key={warehouse.id}>{warehouse.name}</th>)}<th>Всего</th><th>Минимум</th></tr></thead><tbody>{products.map((product) => { const balances = warehouses.map((warehouse) => stock.find((row) => row.productId === product.id && row.warehouseId === warehouse.id)?.quantity ?? 0); return <tr key={product.id}><td><div className="product-cell"><div className="product-thumb"><Package size={17} /></div><div><strong>{product.name}</strong><span>{product.sku}</span></div></div></td>{balances.map((quantity, index) => <td key={warehouses[index].id}>{quantity} {product.unit}</td>)}<td><strong>{product.stock}</strong></td><td>{product.min_stock}</td></tr>; })}</tbody></table>{products.length === 0 && <EmptyState title="Нет товаров для отображения" />}</div></section><section className="panel table-panel compact"><div className="panel-head"><div><h2>Журнал движений</h2><p>Приходы, продажи, перемещения и инвентаризации</p></div></div><MovementTable movements={movements} /></section></>;
}

function Status({ children, tone = "green" }: { children: ReactNode; tone?: "green" | "amber" | "blue" | "gray" }) { return <span className={`status status-${tone}`}><i />{children}</span>; }
function RowActions({ onEdit, onDelete }: { onEdit?: () => void; onDelete?: () => void }) { return <div className="live-row-actions">{onEdit && <button className="secondary" onClick={onEdit}>Изменить</button>}{onDelete && <button className="live-danger" onClick={onDelete}>Удалить</button>}</div>; }

function MovementTable({ movements }: { movements: Movement[] }) {
  const labels = { receipt: "Поступление", sale: "Продажа", transfer: "Перемещение", inventory: "Инвентаризация" };
  return <div className="table-scroll"><table><thead><tr><th>Документ</th><th>Операция</th><th>Товар</th><th>Склад</th><th>Количество</th><th>Дата</th></tr></thead><tbody>{movements.map((item) => <tr key={item.id}><td><strong>{item.document}</strong></td><td><Status tone={item.type === "sale" ? "blue" : item.type === "transfer" ? "gray" : "green"}>{labels[item.type]}</Status></td><td>{item.product}</td><td>{item.warehouse}</td><td className={item.quantity > 0 ? "positive" : "negative"}>{item.quantity > 0 ? "+" : ""}{item.quantity} шт.</td><td>{dates(item.createdAt)}</td></tr>)}</tbody></table>{movements.length === 0 && <EmptyState title="Движений пока нет" />}</div>;
}

function SalesPage({ sales, canCreate, canComplete, onAdd, onComplete, onPay }: { sales: Sale[]; canCreate: boolean; canComplete: boolean; onAdd: () => void; onComplete: (id: number) => void; onPay: (id: number) => void }) {
  const label = { paid: "Оплачено", partially_paid: "Частично оплачено", unpaid: "Ожидает оплаты" };
  return <section className="panel table-panel"><div className="table-toolbar"><span className="live-count">{sales.length} заказов и продаж</span>{canCreate && <button className="primary" onClick={onAdd}><Plus size={16} /> Создать реализацию</button>}</div><div className="table-scroll"><table><thead><tr><th>Номер</th><th>Клиент</th><th>Склад</th><th>Сумма</th><th>Статус заказа</th><th>Долг</th><th>Статус оплаты</th><th>Дата</th><th>Действие</th></tr></thead><tbody>{sales.map((sale) => <tr key={sale.id}><td><strong>{sale.number}</strong></td><td>{sale.client || "—"}</td><td>{sale.warehouse}</td><td>{money(sale.total)}</td><td><Status tone={sale.status === "completed" ? "green" : "amber"}>{sale.status === "completed" ? "Проведена" : "Черновик"}</Status></td><td>{sale.status === "completed" ? money(sale.debt) : "—"}</td><td>{sale.status === "draft" ? "—" : <Status tone={sale.paymentStatus === "paid" ? "green" : sale.paidAmount > 0 ? "blue" : "amber"}>{label[sale.paymentStatus]}</Status>}</td><td>{dates(sale.createdAt)}</td><td>{sale.status === "draft" && canComplete ? <button className="secondary" onClick={() => onComplete(sale.id)}>Провести</button> : sale.status === "completed" && sale.debt > 0 ? <button className="secondary" onClick={() => onPay(sale.id)}>Принять оплату</button> : "—"}</td></tr>)}</tbody></table>{sales.length === 0 && <EmptyState title="Продаж пока нет" />}</div></section>;
}

function PurchasesPage({ purchases, canCreate, canReceive, onAdd, onReceive }: { purchases: Purchase[]; canCreate: boolean; canReceive: boolean; onAdd: () => void; onReceive: (id: number) => void }) {
  return <section className="panel table-panel"><div className="table-toolbar"><span className="live-count">{purchases.length} заказов поставщикам</span>{canCreate && <button className="primary" onClick={onAdd}><Plus size={16} /> Новая закупка</button>}</div><div className="table-scroll"><table><thead><tr><th>Номер</th><th>Поставщик</th><th>Склад</th><th>Состав</th><th>Сумма</th><th>Статус</th><th>Создана</th><th>Действие</th></tr></thead><tbody>{purchases.map((purchase) => <tr key={purchase.id}><td><strong>{purchase.number}</strong></td><td>{purchase.supplier}</td><td>{purchase.warehouse}</td><td>{purchase.items.map((item) => `${item.product} × ${item.quantity}`).join(", ")}</td><td>{money(purchase.total)}</td><td><Status tone={purchase.status === "received" ? "green" : "amber"}>{purchase.status === "received" ? "Поступило" : "Черновик"}</Status></td><td>{dates(purchase.createdAt)}</td><td>{canReceive && purchase.status === "draft" && <button className="secondary" onClick={() => onReceive(purchase.id)}>Провести поступление</button>}</td></tr>)}</tbody></table>{purchases.length === 0 && <EmptyState title="Закупок пока нет" />}</div></section>;
}

function FinancePage({ finances, onAdd }: { finances: Finance[]; onAdd: () => void }) {
  const income = finances.filter((row) => row.type === "income").reduce((sum, row) => sum + row.amount, 0);
  const expense = finances.filter((row) => row.type === "expense").reduce((sum, row) => sum + row.amount, 0);
  return <><p className="live-summary-note">Итоги рассчитаны по последним {finances.length} операциям журнала.</p><section className="finance-summary"><article><ArrowDownLeft /><span>Поступления</span><strong>{money(income)}</strong></article><article><ArrowUpRight /><span>Расходы</span><strong>{money(expense)}</strong></article><article className="dark-card"><CircleDollarSign /><span>Денежный поток</span><strong>{money(income - expense)}</strong></article></section><section className="panel table-panel"><div className="table-toolbar"><span className="live-count">Последние {finances.length} операций</span><button className="primary" onClick={onAdd}><Plus size={16} /> Новый расход</button></div><div className="table-scroll"><table><thead><tr><th>Операция</th><th>Категория</th><th>Документ</th><th>Дата</th><th>Сумма</th></tr></thead><tbody>{finances.map((row) => <tr key={row.id}><td>{row.description}</td><td>{row.category}</td><td>{row.document ?? "—"}</td><td>{dates(row.createdAt)}</td><td className={row.type === "income" ? "positive" : "negative"}>{row.type === "income" ? "+" : "−"}{money(row.amount)}</td></tr>)}</tbody></table>{finances.length === 0 && <EmptyState title="Финансовых операций пока нет" />}</div></section></>;
}

function ReportsPage({ report, period, loading, onPeriodChange, onApply }: { report: Report | null; period: { from: string; to: string }; loading: boolean; onPeriodChange: (period: { from: string; to: string }) => void; onApply: () => void }) {
  return <>
    <form className="panel report-period-bar" onSubmit={(event) => { event.preventDefault(); onApply(); }}>
      <label>С даты<input type="date" required value={period.from} max={period.to} onChange={(event) => onPeriodChange({ ...period, from: event.target.value })} /></label>
      <label>По дату<input type="date" required value={period.to} min={period.from} onChange={(event) => onPeriodChange({ ...period, to: event.target.value })} /></label>
      <button className="primary" disabled={loading}><Check size={16} /> {loading ? "Обновляем…" : "Показать отчёт"}</button>
      {report && <span>Период отчёта: {report.period.from} — {report.period.to}</span>}
    </form>
    {!report ? <EmptyState title="Отчёт загружается или недоступен для этой роли" /> : <>
      <section className="metrics-grid"><Metric label="Выручка" value={money(report.summary.revenue)} detail={`${report.summary.salesCount} продаж`} icon={ArrowUpRight} /><Metric label="Получено" value={money(report.summary.received)} detail="оплаты покупателей" icon={ArrowDownLeft} /><Metric label="Задолженность" value={money(report.summary.debt)} detail="неоплаченный остаток" icon={CircleDollarSign} /><Metric label="Средний чек" value={money(report.summary.averageCheck)} detail={`${report.period.from} — ${report.period.to}`} icon={ShoppingCart} /></section>
      <section className="reports-grid"><article className="panel chart-panel"><div className="panel-head"><div><h2>Выручка и оплаты</h2><p>По дате оформления продажи</p></div></div><div className="chart-wrap large"><ResponsiveContainer width="100%" height="100%"><AreaChart data={report.revenueByDay}><CartesianGrid stroke="#eceee9" vertical={false} /><XAxis dataKey="day" axisLine={false} tickLine={false} /><YAxis axisLine={false} tickLine={false} /><Tooltip formatter={(value) => money(Number(value))} /><Area type="monotone" dataKey="revenue" name="Выручка" stroke="#58731b" fill="#dfff9b" /><Area type="monotone" dataKey="received" name="Получено" stroke="#547ca6" fill="#dcecff" /></AreaChart></ResponsiveContainer></div></article><article className="panel ranking"><div className="panel-head"><div><h2>Популярные товары</h2><p>По количеству продаж за период</p></div></div>{report.popularProducts.map((item, index) => <div key={item.productId}><b>{index + 1}</b><span><strong>{item.name}</strong><small>{item.quantitySold} шт. · {item.salesCount} продаж</small></span><em>{money(item.revenue)}</em></div>)}{report.popularProducts.length === 0 && <p className="live-empty-inline">В этом периоде продаж нет.</p>}</article></section>
      <section className="panel table-panel report-warehouse-panel"><div className="panel-head"><div><h2>Запасы по складам</h2><p>Текущие остатки, независимо от выбранного периода продаж</p></div></div><div className="table-scroll"><table><thead><tr><th>Склад</th><th>Позиции</th><th>Единицы товара</th><th>Оценка по закупке</th></tr></thead><tbody>{report.stockByWarehouse.map((row) => <tr key={row.warehouseId}><td><strong>{row.warehouse}</strong></td><td>{row.productCount}</td><td>{row.units}</td><td>{money(row.purchaseValue)}</td></tr>)}</tbody></table>{report.stockByWarehouse.length === 0 && <p className="live-empty-inline">Склады пока не добавлены.</p>}</div></section>
      <section className="panel live-stock-summary"><Package /><span>Всего: {report.stockSummary.units} шт. в {report.stockSummary.productCount} позициях · оценка по закупочной цене {money(report.stockSummary.purchaseValue)} · ниже минимума {report.stockSummary.lowStockCount}</span></section>
    </>}
  </>;
}

function PartnersPage({ partners, canEdit, canDelete, onAdd, onEdit, onDelete }: { partners: Partner[]; canEdit: boolean; canDelete: boolean; onAdd: () => void; onEdit: (id: number) => void; onDelete: (id: number) => void }) {
  return <section className="panel table-panel"><div className="table-toolbar"><span className="live-count">{partners.length} клиентов и поставщиков</span><button className="primary" onClick={onAdd}><Plus size={16} /> Добавить контрагента</button></div><div className="table-scroll"><table><thead><tr><th>Название</th><th>Тип</th><th>ИНН</th><th>Телефон</th><th>Email</th>{(canEdit || canDelete) && <th>Действие</th>}</tr></thead><tbody>{partners.map((partner) => <tr key={partner.id}><td><strong>{partner.name}</strong></td><td>{partner.type === "client" ? "Клиент" : "Поставщик"}</td><td>{partner.inn || "—"}</td><td>{partner.phone || "—"}</td><td>{partner.email || "—"}</td>{(canEdit || canDelete) && <td><RowActions onEdit={canEdit ? () => onEdit(partner.id) : undefined} onDelete={canDelete ? () => onDelete(partner.id) : undefined} /></td>}</tr>)}</tbody></table>{partners.length === 0 && <EmptyState title="Контрагентов пока нет" />}</div></section>;
}

function EmployeesPage({ employees, onAdd }: { employees: Employee[]; onAdd: () => void }) {
  return <section className="panel table-panel"><div className="table-toolbar"><div><strong>Сотрудники</strong><p className="live-count">{employees.length} учётных записей</p></div><button className="primary" onClick={onAdd}><Plus size={16} /> Создать сотрудника</button></div><div className="table-scroll"><table><thead><tr><th>Имя</th><th>Email</th><th>Роль</th><th>Состояние</th><th>Создана</th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.id}><td><strong>{employee.name}</strong></td><td>{employee.email}</td><td>{roleNames[employee.role]}</td><td><Status tone={employee.active ? "green" : "gray"}>{employee.active ? "Активна" : "Отключена"}</Status></td><td>{dates(employee.createdAt)}</td></tr>)}</tbody></table>{employees.length === 0 && <EmptyState title="Сотрудников пока нет" />}</div></section>;
}
function EmptyState({ title }: { title: string }) { return <div className="live-empty"><Package size={20} /><span>{title}</span></div>; }

function WorkspaceModal({ type, id, data, onClose, onSubmit }: { type: string; id?: number; data: WorkspaceData; onClose: () => void; onSubmit: (action: () => Promise<unknown>, message: string) => Promise<void> }) {
  const [saleStatus, setSaleStatus] = useState<"draft" | "completed">("completed");
  const existing = type === "product" && id ? data.products.find((item) => item.id === id) : undefined;
  const existingCategory = type === "category" && id ? data.categories.find((item) => item.id === id) : undefined;
  const existingPartner = type === "partner" && id ? data.partners.find((item) => item.id === id) : undefined;
  const existingWarehouse = type === "warehouse" && id ? data.warehouses.find((item) => item.id === id) : undefined;
  const selectedSale = type === "payment" && id ? data.sales.find((item) => item.id === id) : undefined;
  const closeOnBackdrop = (event: React.MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onClose(); };
  let title = "Документ";
  let form: ReactNode;
  let save: (values: FormData) => Promise<void> = async () => undefined;

  if (type === "product") {
    title = existing ? "Изменить товар" : "Новая карточка товара";
    form = <><Field label="Артикул" name="sku" defaultValue={existing?.sku ?? ""} required maxLength={40} /><Field label="Наименование" name="name" defaultValue={existing?.name ?? ""} required maxLength={160} /><SelectField label="Категория" name="category" required options={data.categories.map((item) => [item.name, item.name])} /><Field label="Единица измерения" name="unit" defaultValue={existing?.unit ?? "шт."} required maxLength={16} /><div className="live-form-grid"><Field label="Закупочная цена" name="purchase_price" type="number" min="0" step="0.01" defaultValue={existing?.purchase_price ?? 0} required /><Field label="Цена продажи" name="sale_price" type="number" min="0" step="0.01" defaultValue={existing?.sale_price ?? 0} required /><Field label="Минимальный запас" name="min_stock" type="number" min="0" step="1" defaultValue={existing?.min_stock ?? 0} required /></div>{data.categories.length === 0 && <p className="form-error">Сначала создайте категорию товара.</p>}</>;
    save = async (values) => { const body = { sku: values.get("sku"), name: values.get("name"), category: values.get("category"), unit: values.get("unit"), purchase_price: Number(values.get("purchase_price")), sale_price: Number(values.get("sale_price")), min_stock: Number(values.get("min_stock")) }; await onSubmit(() => apiRequest(existing ? `/products/${existing.id}` : "/products", { method: existing ? "PATCH" : "POST", body }), existing ? "Карточка товара обновлена" : "Товар добавлен"); };
  } else if (type === "category") {
    title = existingCategory ? "Изменить категорию" : "Новая категория"; form = <Field label="Название категории" name="name" defaultValue={existingCategory?.name ?? ""} required maxLength={80} minLength={2} />;
    save = async (values) => onSubmit(() => apiRequest(existingCategory ? `/categories/${existingCategory.id}` : "/categories", { method: existingCategory ? "PATCH" : "POST", body: { name: values.get("name") } }), existingCategory ? "Категория обновлена" : "Категория добавлена");
  } else if (type === "partner") {
    title = existingPartner ? "Изменить контрагента" : "Новый контрагент"; form = <><SelectField label="Тип" name="type" required options={[["client", "Клиент"], ["supplier", "Поставщик"]]} selected={existingPartner?.type} /><Field label="Название" name="name" defaultValue={existingPartner?.name ?? ""} required maxLength={160} /><div className="live-form-grid"><Field label="ИНН" name="inn" defaultValue={existingPartner?.inn ?? ""} maxLength={12} /><Field label="Телефон" name="phone" defaultValue={existingPartner?.phone ?? ""} maxLength={32} /></div><Field label="Email" name="email" type="email" defaultValue={existingPartner?.email ?? ""} maxLength={254} /></>;
    save = async (values) => onSubmit(() => apiRequest(existingPartner ? `/partners/${existingPartner.id}` : "/partners", { method: existingPartner ? "PATCH" : "POST", body: { type: values.get("type"), name: values.get("name"), inn: values.get("inn"), phone: values.get("phone"), email: values.get("email") } }), existingPartner ? "Контрагент обновлён" : "Контрагент добавлен");
  } else if (type === "warehouse") {
    title = existingWarehouse ? "Изменить склад" : "Новый склад"; form = <><Field label="Название" name="name" defaultValue={existingWarehouse?.name ?? ""} required maxLength={120} /><Field label="Адрес" name="address" defaultValue={existingWarehouse?.address ?? ""} required maxLength={240} /><Field label="Ответственный" name="responsible" defaultValue={existingWarehouse?.responsible ?? ""} required maxLength={100} /></>;
    save = async (values) => onSubmit(() => apiRequest(existingWarehouse ? `/warehouses/${existingWarehouse.id}` : "/warehouses", { method: existingWarehouse ? "PATCH" : "POST", body: { name: values.get("name"), address: values.get("address"), responsible: values.get("responsible") } }), existingWarehouse ? "Склад обновлён" : "Склад добавлен");
  } else if (type === "sale") {
    title = "Новая реализация"; form = <><SelectField label="Статус заказа" name="status" required options={[["draft", "Сохранить как черновик"], ["completed", "Провести сразу"]]} selected="completed" onChange={(value) => setSaleStatus(value as "draft" | "completed")} /><SelectField label="Клиент" name="clientId" required options={data.partners.filter((item) => item.type === "client").map((item) => [String(item.id), item.name])} /><SelectField label="Склад" name="warehouseId" required options={data.warehouses.map((item) => [String(item.id), item.name])} /><SelectField label="Товар" name="productId" required options={data.products.map((item) => [String(item.id), `${item.name} · ${item.stock} ${item.unit} · ${money(item.sale_price)}`])} /><div className="live-form-grid"><Field label="Количество" name="quantity" type="number" min="1" step="1" defaultValue={1} required /><Field label="Скидка, %" name="discount" type="number" min="0" max="100" step="0.01" defaultValue={0} required /></div><div className="live-form-grid"><Field label="Оплата сейчас" name="initialPayment" type="number" min="0" step="0.01" defaultValue={0} required disabled={saleStatus === "draft"} /><SelectField label="Способ оплаты" name="paymentMethod" options={[["transfer", "Перевод"], ["card", "Карта"], ["cash", "Наличные"]]} /></div><p className="live-form-hint">Черновик не меняет остатки и не принимает оплату. Остатки спишутся после проведения заказа.</p></>;
    save = async (values) => { const status = values.get("status"); await onSubmit(() => apiRequest("/sales", { method: "POST", body: { clientId: Number(values.get("clientId")), warehouseId: Number(values.get("warehouseId")), status, initialPayment: Number(values.get("initialPayment")), paymentMethod: values.get("paymentMethod"), items: [{ productId: Number(values.get("productId")), quantity: Number(values.get("quantity")), discount: Number(values.get("discount")) }] } }), status === "draft" ? "Черновик продажи сохранён" : "Продажа проведена, остаток обновлён"); };
  } else if (type === "purchase") {
    title = "Новая закупка"; form = <><SelectField label="Поставщик" name="supplierId" required options={data.partners.filter((item) => item.type === "supplier").map((item) => [String(item.id), item.name])} /><SelectField label="Склад поступления" name="warehouseId" required options={data.warehouses.map((item) => [String(item.id), item.name])} /><SelectField label="Товар" name="productId" required options={data.products.map((item) => [String(item.id), `${item.name} · ${money(item.purchase_price)}`])} /><div className="live-form-grid"><Field label="Количество" name="quantity" type="number" min="1" step="1" defaultValue={1} required /><Field label="Цена закупки за единицу" name="price" type="number" min="0" step="0.01" defaultValue={data.products[0]?.purchase_price ?? 0} required /></div><p className="live-form-hint">Сначала создаётся черновик. Остатки изменятся после нажатия «Провести поступление».</p></>;
    save = async (values) => onSubmit(() => apiRequest("/purchases", { method: "POST", body: { supplierId: Number(values.get("supplierId")), warehouseId: Number(values.get("warehouseId")), items: [{ productId: Number(values.get("productId")), quantity: Number(values.get("quantity")), price: Number(values.get("price")) }] } }), "Черновик закупки создан");
  } else if (type === "transfer") {
    title = "Перемещение между складами"; form = <><SelectField label="Со склада" name="sourceWarehouseId" required options={data.warehouses.map((item) => [String(item.id), item.name])} /><SelectField label="На склад" name="destinationWarehouseId" required options={data.warehouses.map((item) => [String(item.id), item.name])} /><SelectField label="Товар" name="productId" required options={data.products.map((item) => [String(item.id), `${item.name} · ${item.stock} ${item.unit}`])} /><Field label="Количество" name="quantity" type="number" min="1" step="1" defaultValue={1} required /></>;
    save = async (values) => onSubmit(() => apiRequest("/transfers", { method: "POST", body: { sourceWarehouseId: Number(values.get("sourceWarehouseId")), destinationWarehouseId: Number(values.get("destinationWarehouseId")), items: [{ productId: Number(values.get("productId")), quantity: Number(values.get("quantity")) }] } }), "Перемещение проведено");
  } else if (type === "inventory") {
    title = "Сверка остатков"; form = <><SelectField label="Склад" name="warehouseId" required options={data.warehouses.map((item) => [String(item.id), item.name])} /><SelectField label="Товар" name="productId" required options={data.products.map((item) => [String(item.id), item.name])} /><Field label="Фактически пересчитано" name="countedQuantity" type="number" min="0" step="1" defaultValue={0} required /></>;
    save = async (values) => onSubmit(() => apiRequest("/inventory-counts", { method: "POST", body: { warehouseId: Number(values.get("warehouseId")), items: [{ productId: Number(values.get("productId")), countedQuantity: Number(values.get("countedQuantity")) }] } }), "Инвентаризация завершена, остаток скорректирован");
  } else if (type === "payment" && selectedSale) {
    title = `Оплата · ${selectedSale.number}`; form = <><p className="live-form-hint">Остаток долга: <strong>{money(selectedSale.debt)}</strong></p><Field label="Сумма оплаты" name="amount" type="number" min="0.01" max={selectedSale.debt} step="0.01" required /><SelectField label="Способ оплаты" name="method" required options={[["transfer", "Перевод"], ["card", "Карта"], ["cash", "Наличные"]]} /><Field label="Назначение или номер документа" name="reference" maxLength={100} /></>;
    save = async (values) => onSubmit(() => apiRequest(`/sales/${selectedSale.id}/payments`, { method: "POST", body: { amount: Number(values.get("amount")), method: values.get("method"), reference: values.get("reference") } }), "Оплата записана");
  } else if (type === "employee") {
    title = "Новый сотрудник"; form = <><Field label="Имя" name="name" required minLength={2} maxLength={100} /><Field label="Email" name="email" type="email" required maxLength={254} /><Field label="Временный пароль (минимум 12 символов)" name="password" type="password" required minLength={12} maxLength={200} /><SelectField label="Роль" name="role" required options={[["director", "Директор"], ["accountant", "Бухгалтер"], ["manager", "Менеджер"], ["storekeeper", "Кладовщик"], ["admin", "Администратор"]]} /></>;
    save = async (values) => onSubmit(() => apiRequest("/auth/users", { method: "POST", body: { name: values.get("name"), email: values.get("email"), password: values.get("password"), role: values.get("role") } }), "Сотрудник создан");
  } else if (type === "expense") {
    title = "Новый расход"; form = <><Field label="Категория" name="category" required minLength={2} maxLength={80} placeholder="Например, аренда или доставка" /><Field label="Сумма" name="amount" type="number" min="0.01" step="0.01" required /><Field label="Описание" name="description" required minLength={2} maxLength={200} /><Field label="Номер документа" name="document" maxLength={100} /></>;
    save = async (values) => onSubmit(() => apiRequest("/finances", { method: "POST", body: { type: "expense", category: values.get("category"), amount: Number(values.get("amount")), description: values.get("description"), document: values.get("document") } }), "Расход записан");
  } else return null;

  const canSubmit = type === "product" ? data.categories.length > 0
    : type === "sale" ? data.partners.some((partner) => partner.type === "client") && data.warehouses.length > 0 && data.products.length > 0
      : type === "purchase" ? data.partners.some((partner) => partner.type === "supplier") && data.warehouses.length > 0 && data.products.length > 0
        : type === "transfer" ? data.warehouses.length > 1 && data.products.length > 0
          : type === "inventory" ? data.warehouses.length > 0 && data.products.length > 0
            : type === "payment" ? Boolean(selectedSale)
              : true;

  return <div className="modal-layer" onMouseDown={closeOnBackdrop}><form className="modal live-modal" onSubmit={(event) => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}><div className="modal-head"><div><span>ПУЛЬС · НОВЫЙ ДОКУМЕНТ</span><h2>{title}</h2></div><button type="button" onClick={onClose} aria-label="Закрыть"><X size={19} /></button></div><div className="modal-body">{form}</div><div className="modal-foot"><button type="button" className="secondary" onClick={onClose}>Отмена</button><button className="primary" disabled={!canSubmit}><Check size={16} /> Сохранить</button></div></form></div>;
}

function Field({ label, name, defaultValue, type = "text", required = false, ...props }: { label: string; name: string; defaultValue?: string | number; type?: string; required?: boolean; [key: string]: unknown }) { return <label className="live-field">{label}<input name={name} type={type} defaultValue={defaultValue} required={required} {...props} /></label>; }
function SelectField({ label, name, options, required = false, selected, onChange }: { label: string; name: string; options: Array<[string, string]>; required?: boolean; selected?: string; onChange?: (value: string) => void }): ReactNode { return <label className="live-field">{label}<select name={name} required={required} defaultValue={selected ?? options[0]?.[0] ?? ""} disabled={options.length === 0} onChange={(event) => onChange?.(event.target.value)}>{options.map(([value, title]) => <option value={value} key={value}>{title}</option>)}</select>{options.length === 0 && <small>Сначала добавьте подходящую запись.</small>}</label>; }

function exportCurrent(page: Page, data: WorkspaceData) {
  const reportRows: unknown[] = data.report ? [
    ...[
      ["Период с", data.report.period.from],
      ["Период по", data.report.period.to],
      ["Количество продаж", data.report.summary.salesCount],
      ["Выручка", data.report.summary.revenue],
      ["Получено", data.report.summary.received],
      ["Задолженность", data.report.summary.debt],
      ["Средний чек", data.report.summary.averageCheck],
      ["Количество единиц в остатке", data.report.stockSummary.units],
      ["Стоимость остатков по закупке", data.report.stockSummary.purchaseValue],
      ["Позиций ниже минимума", data.report.stockSummary.lowStockCount]
    ].map(([label, value]) => ({ раздел: "Итоги", показатель: label, значение: value })),
    ...data.report.revenueByDay.map((row) => ({ раздел: "Выручка по дням", дата: row.day, выручка: row.revenue, получено: row.received, продаж: row.salesCount })),
    ...data.report.popularProducts.map((row) => ({ раздел: "Популярные товары", артикул: row.sku, товар: row.name, продано: row.quantitySold, выручка: row.revenue, продаж: row.salesCount })),
    ...data.report.stockByWarehouse.map((row) => ({ раздел: "Запасы по складам", склад: row.warehouse, позиций: row.productCount, единиц: row.units, стоимость: row.purchaseValue }))
  ] : [];
  const rows: unknown[] = page === "products" ? data.products : page === "warehouse" ? data.stock : page === "sales" ? data.sales : page === "purchases" ? data.purchases : page === "finance" ? data.finances : page === "partners" ? data.partners : page === "reports" ? reportRows : data.movements;
  if (!rows.length) return;
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row as Record<string, unknown>)))];
  const csv = [columns.join(";"), ...rows.map((row) => columns.map((column) => {
    const value = (row as Record<string, unknown>)[column];
    const raw = value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
    const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(";"))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = `puls-${page}-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default LiveWorkspace;
