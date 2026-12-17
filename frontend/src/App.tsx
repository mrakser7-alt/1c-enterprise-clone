import { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import { ApiError } from "../../backend/src/ledger/model";
import {
  loadWorkspace,
  onPages,
  readSession,
  saveSession,
  send,
  type Session,
  type Workspace,
} from "./lib/client";
import {
  lastDays,
  messageOf,
  roleCan,
  routes,
  today,
  type Context,
  type Dialog,
  type Filter,
  type Page,
  type Period,
} from "./lib/ui";
import { Access } from "./components/Access";
import { Navigation, Topbar } from "./components/Navigation";
import { Brand } from "./components/Common";
import { Dialogs } from "./components/Dialogs";
import { Overview, Reports } from "./pages/Analytics";
import { Catalog, Employees, Partners, Warehouse } from "./pages/Directories";
import { Finance, Purchases, Sales } from "./pages/Documents";

const screens = {
  dashboard: Overview,
  products: Catalog,
  warehouse: Warehouse,
  sales: Sales,
  purchases: Purchases,
  finance: Finance,
  reports: Reports,
  partners: Partners,
  employees: Employees,
};
function currentPage(session: Session): Page {
  const page = location.hash.slice(1) as Page;
  if (Object.hasOwn(routes, page) && roleCan(session.user.role)(routes[page])) return page;
  return session.user.role === "storekeeper" ? "warehouse" : "dashboard";
}
let firstLaunch: Promise<Session | null> | undefined;
async function restore() {
  const stored = readSession();
  if (stored && "company" in stored) {
    try {
      return await (await import("./browser/accounts")).resume(stored);
    } catch (e) {
      saveSession(null);
      throw e;
    }
  }
  if (stored || !onPages) return stored;
  const { listCompanies } = await import("./browser/storage");
  if ((await listCompanies()).length) return null;
  const { openExample } = await import("./browser/accounts");
  return openExample();
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [reason, setReason] = useState("");
  const enter = useCallback((value: Session) => {
    const previous = readSession();
    saveSession(value);
    if (previous && "company" in previous && value.token !== previous.token)
      void import("./browser/accounts").then((m) => m.signOut(previous)).catch(() => undefined);
    setSession(value);
    setReason("");
  }, []);
  const leave = useCallback(
    (message = "") => {
      if (session && "company" in session)
        void import("./browser/accounts").then((m) => m.signOut(session)).catch(() => undefined);
      saveSession(null);
      history.replaceState(null, "", location.pathname + location.search);
      setSession(null);
      setReason(message);
    },
    [session],
  );
  useEffect(() => {
    let active = true;
    firstLaunch ??= restore();
    firstLaunch
      .then((value) => {
        if (active && value) enter(value);
      })
      .catch((error) => {
        if (active) setReason(messageOf(error));
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [enter]);
  if (!ready)
    return (
      <div className="splash">
        <Brand />
        <span>Открываем предприятие…</span>
      </div>
    );
  if (!session) return <Access enter={enter} reason={reason} />;
  return <WorkspaceView key={session.token} session={session} enter={enter} leave={leave} />;
}

export function WorkspaceView({
  session,
  enter,
  leave,
}: {
  session: Session;
  enter: (next: Session) => void;
  leave: (reason?: string) => void;
}) {
  const [page, setPage] = useState(() => currentPage(session));
  const [filter, setFilter] = useState<Filter>({});
  const [period, setPeriod] = useState<Period>(() => lastDays(7));
  const [data, setData] = useState<Workspace>();
  const [error, setError] = useState("");
  const [dialog, open] = useState<Dialog | null>(null);
  const [sidebar, setSidebar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const requestId = useRef(0);
  const writing = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const can = roleCan(session.user.role);
  useEffect(() => {
    if (!("company" in session)) return;
    const timer = window.setTimeout(
      () => leave("Сессия истекла. Войдите снова"),
      Math.max(0, session.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [leave, session]);
  const expire = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        leave(error.message);
        return true;
      }
      return false;
    },
    [leave],
  );

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const next = await loadWorkspace(session, period);
      if (id !== requestId.current) return;
      setData(next);
      setError("");
    } catch (error) {
      if (id === requestId.current && !expire(error)) setError(messageOf(error));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [session, period, expire]);

  useEffect(() => {
    void refresh();
    const update = () => {
      if (!document.hidden && !writing.current) void refresh();
    };
    const sync =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("pulse:" + ("company" in session ? session.company.id : session.api))
        : null;
    channel.current = sync;
    if (sync) sync.onmessage = update;
    const day = today();
    const timer = window.setInterval(() => {
      if (today() !== day && period.to === day) {
        const length = Math.round((Date.parse(day) - Date.parse(period.from)) / 86400000) + 1;
        if ([1, 7, 30].includes(length)) setPeriod(lastDays(length));
        else if (period.from === day.slice(0, 7) + "-01")
          setPeriod({ from: today().slice(0, 7) + "-01", to: today() });
      }
      if ("api" in session || today() !== day) update();
    }, 30000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      requestId.current++;
      sync?.close();
      channel.current = null;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh, session, period]);

  const navigate = (next: Page, initial: Filter = {}) => {
    if (!can(routes[next])) return;
    if (location.hash !== "#" + next) history.pushState(null, "", "#" + next);
    setPage(next);
    setFilter(initial);
    setSidebar(false);
    open(null);
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const back = () => {
      setPage(currentPage(session));
      setFilter({});
      open(null);
      setSidebar(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", back);
    return () => window.removeEventListener("hashchange", back);
  }, [session]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const save: Context["save"] = async (method, path, body, message, after) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      await send(session, method, path, body);
      channel.current?.postMessage("refresh");
      await refresh();
      open(null);
      if (after) navigate(after);
      setNotice(message);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await refresh();
      if (!expire(error)) throw error;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  if (!data)
    return (
      <div className="splash">
        <Brand />
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className="primary" onClick={refresh}>
              Повторить
            </button>
            <button className="secondary" onClick={() => leave()}>
              Вернуться ко входу
            </button>
          </>
        ) : (
          <span>Загружаем документы…</span>
        )}
      </div>
    );
  const ctx: Context = {
    session,
    data,
    page,
    period,
    filter,
    busy,
    can,
    navigate,
    open,
    save,
    changePeriod: setPeriod,
    setFilter: (patch) => setFilter((previous) => ({ ...previous, ...patch })),
    flash: setNotice,
    enter,
    signOut: () => leave(),
  };
  const Screen = screens[page];
  return (
    <div className="shell">
      <Navigation ctx={ctx} expanded={sidebar} close={() => setSidebar(false)} />
      <main>
        <Topbar ctx={ctx} expand={() => setSidebar(true)} loading={loading} refresh={refresh} />
        <div className="content">
          {error && (
            <div role="alert" className="alert">
              {error}. Показаны последние загруженные данные.
              <button type="button" className="text-button" onClick={refresh}>
                <RefreshCw size={15} />
                Обновить
              </button>
            </div>
          )}
          <Screen ctx={ctx} />
        </div>
      </main>
      {dialog && <Dialogs key={dialog.type + "-" + (dialog.id ?? "new")} ctx={ctx} dialog={dialog} />}
      {notice && (
        <div className="toast" role="status">
          <Check size={18} />
          {notice}
          <button className="icon-btn" onClick={() => setNotice("")} aria-label="Скрыть сообщение">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
