import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  Cloud,
  FileText,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  Search,
  ShoppingCart,
  Truck,
  Users,
  UsersRound,
  Warehouse,
  X,
} from "lucide-react";
import { matches, money, roleNames, routes, titles, type Context, type Icon, type Page } from "../lib/ui";
import { Brand, Empty } from "./Common";

const groups: [string, Page[]][] = [
  ["Главное", ["dashboard", "products", "warehouse"]],
  ["Операции", ["sales", "purchases", "finance"]],
  ["Управление", ["reports", "partners", "employees"]],
];
const icons: Record<Page, Icon> = {
  dashboard: LayoutDashboard,
  products: Package,
  warehouse: Warehouse,
  sales: ShoppingCart,
  purchases: Truck,
  finance: CircleDollarSign,
  reports: BarChart3,
  partners: Users,
  employees: UsersRound,
};
export function companyName(ctx: Context) {
  return "company" in ctx.session ? ctx.session.company.name : "Моё предприятие";
}
export function Navigation({ ctx, expanded, close }: { ctx: Context; expanded: boolean; close: () => void }) {
  const user = ctx.session.user;
  useEffect(() => {
    if (!expanded) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [expanded, close]);
  return (
    <>
      {expanded && <div className="shade" onClick={close} />}
      <aside className={"sidebar" + (expanded ? " expanded" : "")}>
        <div className="side-logo">
          <Brand />
          <button className="icon-btn mobile" onClick={close} aria-label="Закрыть меню">
            <X size={20} />
          </button>
        </div>
        <button
          className="company"
          title={companyName(ctx)}
          aria-label={"Выбрать предприятие · " + companyName(ctx)}
          onClick={() => {
            close();
            ctx.open({ type: "companies" });
          }}
        >
          <Building2 size={17} />
          <span>{companyName(ctx)}</span>
          <ChevronDown size={16} />
        </button>
        <nav aria-label="Разделы">
          {groups.map(([label, pages]) => {
            const visible = pages.filter((p) => ctx.can(routes[p]));
            return (
              visible.length > 0 && (
                <div key={label}>
                  <h3>{label}</h3>
                  {visible.map((p) => {
                    const Icon = icons[p];
                    return (
                      <button
                        key={p}
                        aria-current={p === ctx.page ? "page" : undefined}
                        onClick={() => ctx.navigate(p)}
                      >
                        <Icon size={19} strokeWidth={1.8} />
                        {p === "dashboard" ? "Обзор" : titles[p]}
                      </button>
                    );
                  })}
                </div>
              )
            );
          })}
        </nav>
        <div className="side-bottom">
          <button
            onClick={() => {
              close();
              ctx.open({ type: "help" });
            }}
          >
            <BookOpen size={18} />
            Как работать
          </button>
          <a
            href="https://github.com/mrakser7-alt/1c-enterprise-clone/blob/main/docs/api.md"
            target="_blank"
            rel="noreferrer"
          >
            <FileText size={18} />
            Документация API
          </a>
          <div className="user-block">
            <button
              onClick={() => {
                close();
                ctx.open({ type: "profile" });
              }}
              className="user-name"
            >
              <b className="avatar">{user.name[0].toUpperCase()}</b>
              <span>
                {user.name}
                <small>{roleNames[user.role]}</small>
              </span>
            </button>
            <button onClick={ctx.signOut} className="icon-btn" title="Выйти" aria-label="Выйти">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

export function alerts(ctx: Context) {
  const { products, sales, purchases } = ctx.data;
  return [
    ...products
      .filter((p) => p.stock <= p.min_stock)
      .map((p) => ({
        title: p.stock ? "Низкий остаток" : "Нет на складе",
        detail: p.name + " · " + p.stock + " " + p.unit,
        icon: Package,
        color: "amber",
        action: () => ctx.open({ type: "productInfo", id: p.id }),
      })),
    ...sales
      .filter((s) => s.status === "completed" && s.debt > 0)
      .map((s) => ({
        title: "Ожидает оплаты",
        detail: s.client + " · " + money(s.debt),
        icon: CircleDollarSign,
        color: "purple",
        action: () => ctx.open({ type: "saleInfo", id: s.id }),
      })),
    ...purchases
      .filter((p) => p.status === "draft")
      .map((p) => ({
        title: "Ожидает поступления",
        detail: p.supplier + " · " + money(p.total),
        icon: Truck,
        color: "blue",
        action: () => ctx.open({ type: "purchaseInfo", id: p.id }),
      })),
    ...sales
      .filter((s) => s.status === "draft")
      .map((s) => ({
        title: "Черновик продажи",
        detail: s.client + " · " + money(s.total),
        icon: ClipboardList,
        color: "gray",
        action: () => ctx.open({ type: "saleInfo", id: s.id }),
      })),
  ];
}
export function Alerts({ ctx, preview = false }: { ctx: Context; preview?: boolean }) {
  const all = alerts(ctx);
  return (
    <div className="alert-list">
      {all.slice(0, preview ? 4 : undefined).map(({ title, detail, color, icon: Icon, action }, index) => (
        <button key={index} onClick={action}>
          <span className={"tile " + color}>
            <Icon size={18} />
          </span>
          <span>
            <b>{title}</b>
            <small>{detail}</small>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
      {!all.length && <Empty>Нет документов или остатков, требующих внимания</Empty>}
      {preview && all.length > 0 && (
        <button className="more" onClick={() => ctx.open({ type: "notifications" })}>
          Все уведомления <ArrowRight size={16} />
        </button>
      )}
    </div>
  );
}

export function Topbar({
  ctx,
  loading,
  refresh,
  expand,
}: {
  ctx: Context;
  loading: boolean;
  refresh: () => void;
  expand: () => void;
}) {
  const count = alerts(ctx).length;
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const local = "company" in ctx.session;
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        input.current?.focus();
      } else if (e.key === "Escape") setQuery("");
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  const results = !query.trim()
    ? []
    : [
        ...ctx.data.products
          .filter((p) => matches(query, p.sku, p.name, p.category))
          .slice(0, 5)
          .map((p) => ({
            label: p.name,
            detail: p.sku + " · " + p.stock + " " + p.unit,
            action: () => ctx.open({ type: "productInfo", id: p.id }),
          })),
        ...ctx.data.sales
          .filter((s) => matches(query, s.number, s.client))
          .slice(0, 3)
          .map((s) => ({
            label: s.number + " · " + s.client,
            detail: "Продажа · " + money(s.total),
            action: () => ctx.open({ type: "saleInfo", id: s.id }),
          })),
        ...ctx.data.purchases
          .filter((p) => matches(query, p.supplier, p.number))
          .slice(0, 3)
          .map((p) => ({
            label: p.number + " · " + p.supplier,
            detail: "Закупка · " + money(p.total),
            action: () => ctx.open({ type: "purchaseInfo", id: p.id }),
          })),
        ...ctx.data.partners
          .filter((p) => matches(query, p.name, p.inn, p.phone, p.email))
          .slice(0, 3)
          .map((p) => ({
            label: p.name,
            detail: p.type === "client" ? "Клиент" : "Поставщик",
            action: () => ctx.navigate("partners", { query: p.name }),
          })),
      ];
  return (
    <header className="topbar">
      <button className="icon-btn mobile" onClick={expand} aria-label="Открыть меню">
        <Menu size={21} />
      </button>
      <div
        className="global-search"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setQuery("");
        }}
      >
        <Search size={18} />
        <input
          ref={input}
          value={query}
          type="search"
          aria-label="Поиск по предприятию"
          autoComplete="off"
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Найти товар, документ или клиента"
          onKeyDown={(e) => {
            if (e.key === "Enter" && results.length) {
              results[0].action();
              setQuery("");
              input.current?.blur();
            }
          }}
        />
        {!query && <kbd>⌘ K</kbd>}
        {query.trim() && (
          <div className="results">
            {results.map((r, i) => (
              <button
                key={i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  r.action();
                  setQuery("");
                }}
              >
                <span>
                  {r.label}
                  <small>{r.detail}</small>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
            {!results.length && <Empty>Совпадений нет</Empty>}
          </div>
        )}
      </div>
      <div className="top-actions">
        <button className="storage" onClick={() => ctx.open({ type: "companies" })}>
          {local ? <HardDrive size={16} /> : <Cloud size={16} />}
          {local ? "На устройстве" : "Сервер"}
        </button>
        <button
          className="icon-btn"
          aria-label="Обновить данные"
          title="Обновить данные"
          onClick={refresh}
          disabled={loading}
        >
          <RefreshCw size={17} className={loading ? "spin" : ""} />
        </button>
        <button
          className="icon-btn bell"
          aria-label="Уведомления"
          title="Уведомления"
          onClick={() => ctx.open({ type: "notifications" })}
        >
          <Bell size={20} />
          {count > 0 && <span>{count > 99 ? "99+" : count}</span>}
        </button>
        <button className="avatar" onClick={() => ctx.open({ type: "profile" })} aria-label="Профиль">
          {ctx.session.user.name[0].toUpperCase()}
        </button>
      </div>
    </header>
  );
}
