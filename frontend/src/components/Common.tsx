import {
  useId,
  useRef,
  useEffect,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { downloadCSV, type Column, type Context, type DialogKind, type Sheet } from "../lib/ui";

export function Brand() {
  return (
    <div className="brand">
      <svg width="37" height="37" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="12" fill="currentColor" />
        <path
          d="M6 22h7l4-12 6 20 4-12 2 4h5"
          stroke="#142116"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
      <div>
        Пульс<small>Учёт предприятия</small>
      </div>
    </div>
  );
}
export function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      {label}
      <input {...props} />
    </label>
  );
}
export type Option = [string | number, string];
export function Select({
  label,
  options,
  ...props
}: { label: string; options: Option[] } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="field">
      {label}
      <select {...props} disabled={!options.length || props.disabled}>
        {!options.length && <option value="">Нет записей</option>}
        {options.map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Badge({
  children,
  tone = "green",
}: {
  children: ReactNode;
  tone?: "green" | "amber" | "blue" | "gray" | "red" | "purple";
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={24} />
      {children}
    </div>
  );
}

export function Popup({
  title,
  children,
  close,
  subtitle,
  disabled,
  wide,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  subtitle?: string;
  disabled?: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      node.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        if (!disabled) close();
      }}
      onClick={(e) => {
        if (!disabled && e.target === ref.current) close();
      }}
    >
      <div className="dialog-content">
        <div className="dialog-header">
          <div>
            {subtitle && <small>{subtitle}</small>}
            <h2 id={titleId}>{title}</h2>
          </div>
          <button type="button" className="icon-btn" disabled={disabled} onClick={close} aria-label="Закрыть">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Actions({
  close,
  busy,
  disabled,
  label = "Сохранить",
  danger = false,
}: {
  close: () => void;
  busy: boolean;
  disabled?: boolean;
  label?: string;
  danger?: boolean;
}) {
  return (
    <div className="dialog-actions">
      <button className="secondary" type="button" onClick={close} disabled={busy}>
        Отмена
      </button>
      <button type="submit" className={danger ? "danger" : "primary"} disabled={disabled || busy}>
        {danger ? <Trash2 size={16} /> : <Check size={16} />}
        {busy ? "Сохраняем…" : label}
      </button>
    </div>
  );
}

export function Add({ ctx, type, label }: { ctx: Context; type: DialogKind; label: string }) {
  return (
    <button className="primary" onClick={() => ctx.open({ type })}>
      <Plus size={18} />
      {label}
    </button>
  );
}
export function EntryActions({
  ctx,
  type,
  id,
  name,
  remove,
  edit = true,
  revision,
}: {
  ctx: Context;
  type: DialogKind;
  id: number;
  name: string;
  remove?: string;
  edit?: boolean;
  revision?: number;
}) {
  const label = type === "product" ? "Архивировать" : "Удалить";
  return (
    <div className="row-actions">
      {edit && (
        <button
          className="icon-btn"
          aria-label={"Изменить " + name}
          title="Изменить"
          onClick={() => ctx.open({ type, id })}
        >
          <Pencil size={16} />
        </button>
      )}
      {remove && (
        <button
          className="icon-btn danger-text"
          aria-label={label + " " + name}
          title={label}
          onClick={() =>
            ctx.open({
              type: "confirm",
              prompt: {
                title: label + " запись?",
                detail: name,
                label,
                action: () =>
                  ctx.save(
                    "DELETE",
                    remove + "/" + id,
                    revision ? { revision } : undefined,
                    type === "product" ? "Товар в архиве" : "Запись удалена",
                  ),
              },
            })
          }
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  );
}

export function SearchBox({ ctx, placeholder }: { ctx: Context; placeholder: string }) {
  return (
    <div className="searchbox">
      <Search size={17} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        type="search"
        value={ctx.filter.query ?? ""}
        onChange={(event) => ctx.setFilter({ query: event.target.value })}
      />
    </div>
  );
}
export function FilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option[];
  value?: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      className="filter-select"
      aria-label={label}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map(([key, title]) => (
        <option value={key} key={key}>
          {title}
        </option>
      ))}
    </select>
  );
}
export function Export({
  ctx,
  name,
  rows,
  disabled,
}: {
  ctx: Context;
  name: string;
  rows: Sheet;
  disabled?: boolean;
}) {
  return (
    <button
      className="secondary export"
      disabled={disabled || !rows.length}
      title={disabled ? "Нет данных для выгрузки" : "Скачать таблицу в CSV"}
      onClick={() => {
        downloadCSV(name, rows);
        ctx.flash("Файл CSV подготовлен");
      }}
    >
      <Download size={16} />
      Экспорт CSV
    </button>
  );
}

export function Table<T extends { id: number | string }>({
  ctx,
  name,
  title,
  rows,
  columns,
  actions,
  tools,
  empty,
  simple = false,
}: {
  ctx: Context;
  name: string;
  title: string;
  rows: T[];
  columns: Column<T>[];
  actions?: (row: T) => ReactNode;
  tools?: ReactNode;
  empty?: ReactNode;
  simple?: boolean;
}) {
  const [sort, setSort] = useState<{ index: number; ascending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const filterKey = JSON.stringify(ctx.filter);
  const visibleColumns = columns.filter((col) => !col.csvOnly);
  useEffect(() => {
    setPage(0);
  }, [filterKey, name]);
  const column = sort && visibleColumns[sort.index];
  const ordered =
    column && sort
      ? [...rows].sort((a, b) => {
          const x = column.value(a);
          const y = column.value(b);
          const comparison =
            typeof x === "number" && typeof y === "number"
              ? x - y
              : String(x ?? "").localeCompare(String(y ?? ""), "ru", { numeric: true });
          return sort.ascending ? comparison : -comparison;
        })
      : rows;
  const pages = Math.ceil(ordered.length / 15);
  const current = Math.max(0, Math.min(page, pages - 1));
  const visible = simple ? ordered : ordered.slice(current * 15, current * 15 + 15);
  const csv = [columns.map((c) => c.label), ...ordered.map((row) => columns.map((c) => c.value(row)))];
  return (
    <section className="panel data-panel">
      <div className="table-head">
        <h2>
          {title}
          {!simple && <span className="count">{rows.length}</span>}
        </h2>
        <div className="tools">
          {tools}
          {!simple && <Export ctx={ctx} name={name} rows={csv} disabled={!rows.length} />}
        </div>
      </div>
      {!simple && rows.length > 1 && (
        <div className="mobile-sort">
          <select
            aria-label={"Сортировка · " + title}
            value={sort?.index ?? ""}
            onChange={(event) => {
              setSort(event.target.value ? { index: Number(event.target.value), ascending: true } : null);
              setPage(0);
            }}
          >
            <option value="">Порядок по умолчанию</option>
            {visibleColumns.map((col, i) => (
              <option key={i} value={i}>
                {col.label}
              </option>
            ))}
          </select>
          {sort && (
            <button
              className="icon-btn"
              aria-label="Изменить порядок"
              onClick={() => {
                setSort({ ...sort, ascending: !sort.ascending });
                setPage(0);
              }}
            >
              {sort.ascending ? <ArrowUp size={18} /> : <ArrowDown size={18} />}
            </button>
          )}
        </div>
      )}
      {visible.length ? (
        <div className="scroll">
          <table aria-label={title}>
            <thead>
              <tr>
                {visibleColumns.map((col, i) => (
                  <th
                    key={i}
                    className={col.numeric ? "num" : ""}
                    aria-sort={sort?.index !== i ? "none" : sort.ascending ? "ascending" : "descending"}
                  >
                    {simple ? (
                      col.label
                    ) : (
                      <button
                        onClick={() => {
                          setSort({ index: i, ascending: sort?.index === i ? !sort.ascending : true });
                          setPage(0);
                        }}
                      >
                        {col.label}
                        {sort?.index !== i ? (
                          <ArrowUpDown size={12} />
                        ) : sort.ascending ? (
                          <ArrowUp size={12} />
                        ) : (
                          <ArrowDown size={12} />
                        )}
                      </button>
                    )}
                  </th>
                ))}
                {actions && <th className="num cell-actions">Действия</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  {visibleColumns.map((col, i) => (
                    <td key={i} data-label={col.label} className={col.numeric ? "num" : ""}>
                      {col.display ? col.display(row) : col.value(row) || (col.value(row) === 0 ? 0 : "—")}
                    </td>
                  ))}
                  {actions && <td className="cell-actions">{actions(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>
          {empty ?? "Записей пока нет"}
          {Object.entries(ctx.filter).some(([key, value]) => key !== "tab" && value) && (
            <button className="text-button" onClick={() => ctx.navigate(ctx.page, { tab: ctx.filter.tab })}>
              Сбросить фильтры
            </button>
          )}
        </Empty>
      )}
      {pages > 1 && !simple && (
        <div className="pagination">
          <button
            className="icon-btn"
            aria-label="Предыдущая страница"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          {current + 1} из {pages}
          <button
            className="icon-btn"
            aria-label="Следующая страница"
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </section>
  );
}
