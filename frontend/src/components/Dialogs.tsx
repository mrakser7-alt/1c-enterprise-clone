import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ClipboardList,
  Download,
  LogOut,
  Pencil,
  Plus,
  Printer,
  ShieldCheck,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { onPages, send } from "../lib/client";
import {
  date,
  downloadFile,
  lineTotal,
  messageOf,
  methodNames,
  money,
  roleNames,
  today,
  type Context,
  type Dialog,
  type Payment,
  type Purchase,
  type Sale,
} from "../lib/ui";
import { SaleActions, PurchaseActions } from "../pages/Documents";
import { Access } from "./Access";
import { Badge, Field, Popup } from "./Common";
import { Alerts, companyName } from "./Navigation";
import { DocumentForm } from "./DocumentForm";
import { Editor } from "./Editor";
import { RecordForm } from "./RecordForm";

function Payments({ ctx, sale }: { ctx: Context; sale: Sale }) {
  const [rows, setRows] = useState<Payment[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    send<Payment[]>(ctx.session, "GET", "/sales/" + sale.id + "/payments")
      .then((data) => {
        if (active) {
          setRows(data);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [ctx.session, sale.id, sale.paidAmount]);
  return (
    <>
      <h3>Оплаты</h3>
      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : !rows ? (
        <p>Загружаем оплаты…</p>
      ) : !rows.length ? (
        <p>Платежей пока нет</p>
      ) : (
        <ul className="detail-list">
          {rows.map((p) => (
            <li key={p.id}>
              <div>
                {methodNames[p.method]}
                <small>
                  {date(p.createdAt)} {p.reference}
                </small>
              </div>
              <b>{money(p.amount)}</b>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function DocumentInfo({ ctx, doc }: { ctx: Context; doc: Sale | Purchase }) {
  const sale = "client" in doc;
  const completed = sale ? doc.completedAt : doc.receivedAt;
  const close = () => ctx.open(null);
  return (
    <Popup title={(sale ? "Продажа " : "Закупка ") + doc.number} subtitle={companyName(ctx)} close={close} wide>
      <div className="dialog-body">
        <dl className="details">
          <dt>{sale ? "Клиент" : "Поставщик"}</dt>
          <dd>{sale ? doc.client : doc.supplier}</dd>
          <dt>Склад</dt>
          <dd>{doc.warehouse}</dd>
          <dt>Создано</dt>
          <dd>{date(doc.createdAt)}</dd>
          <dt>Статус</dt>
          <dd>
            {doc.status === "draft" ? (
              <Badge tone="amber">Черновик</Badge>
            ) : (
              <Badge>{sale ? "Проведена" : "Поступило"}</Badge>
            )}{" "}
            {completed && date(completed)}
          </dd>
        </dl>
        <h3>Товары</h3>
        <ul className="detail-list">
          {doc.items.map((item) => {
            const discount = "discount" in item ? Number(item.discount) : 0;
            return (
              <li key={item.productId}>
                <div>
                  {item.product}
                  <small>
                    {item.sku} · {item.quantity} {item.unit} × {money(item.price)}
                    {discount ? " · скидка " + discount + "%" : ""}
                  </small>
                </div>
                <b>{money(lineTotal(item.price, item.quantity, discount))}</b>
              </li>
            );
          })}
        </ul>
        <div className="total-block">
          <b>Итого {money(doc.total)}</b>
          {sale && doc.status === "completed" && (
            <span>
              Оплачено {money(doc.paidAmount)} · Долг {money(doc.debt)}
            </span>
          )}
        </div>
        {sale && doc.status === "completed" && <Payments ctx={ctx} sale={doc} />}
      </div>
      <div className="dialog-actions">
        <button className="secondary small" onClick={() => window.print()}>
          <Printer size={16} />
          Печать
        </button>
        {sale ? <SaleActions ctx={ctx} sale={doc} /> : <PurchaseActions ctx={ctx} purchase={doc} />}
        <button className="primary small" onClick={close}>
          Готово
        </button>
      </div>
    </Popup>
  );
}

function Profile({ ctx }: { ctx: Context }) {
  const { user } = ctx.session;
  const local = "company" in ctx.session ? ctx.session : null;
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!local || !("serviceWorker" in navigator)) return;
    let active = true;
    navigator.serviceWorker.ready
      .then((reg) => {
        if (active && reg.active && reg.scope === new URL(import.meta.env.BASE_URL, location.origin).href)
          setOffline(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [local]);
  return (
    <Popup title={user.name} subtitle={roleNames[user.role]} close={() => ctx.open(null)}>
      <div className="dialog-body">
        <dl className="details">
          <dt>Предприятие</dt>
          <dd>{companyName(ctx)}</dd>
          {user.email && (
            <>
              <dt>Почта</dt>
              <dd>{user.email}</dd>
            </>
          )}
          <dt>Хранилище</dt>
          <dd>{local ? "Этот браузер" : "Сервер предприятия"}</dd>
          {offline && (
            <>
              <dt>Без интернета</dt>
              <dd>Приложение доступно</dd>
            </>
          )}
        </dl>
        {local && (
          <div className="hint">
            Эта база хранится на устройстве. Удаление данных сайта удалит и локальные документы. Для общей базы
            войдите на сервер.
          </div>
        )}
        {local && !local.company.protected && (
          <button className="primary" onClick={() => ctx.open({ type: "protect" })}>
            <ShieldCheck size={18} />
            Настроить вход
          </button>
        )}
        {local && user.role === "admin" && (
          <button className="secondary" onClick={() => ctx.open({ type: "backup" })}>
            <Download size={17} />
            Сохранить резервную копию
          </button>
        )}
        {onPages && (
          <>
            <button className="secondary" onClick={() => ctx.open({ type: "register" })}>
              <Plus size={17} />
              Создать пустое предприятие
            </button>
            <button className="secondary" onClick={() => ctx.open({ type: "companies" })}>
              Выбрать предприятие <ArrowRight size={17} />
            </button>
          </>
        )}
        <button className="secondary" onClick={() => ctx.open({ type: "help" })}>
          <BookOpen size={17} />
          Как работать
        </button>
        <button className="text-button" onClick={ctx.signOut}>
          <LogOut size={17} />
          Выйти из аккаунта
        </button>
      </div>
    </Popup>
  );
}

function BackupForm({ ctx }: { ctx: Context }) {
  const [saving, setSaving] = useState(false);
  return (
    <Editor
      ctx={{ ...ctx, busy: saving }}
      title="Резервная копия"
      label="Скачать копию"
      onSubmit={async (data) => {
        const key = String(data.get("key") ?? "");
        if (key !== data.get("confirm")) throw new Error("Пароли не совпадают");
        if (!("company" in ctx.session)) throw new Error("Доступно только для локальных предприятий");
        setSaving(true);
        try {
          const bytes = await (await import("../browser/backup")).createBackup(ctx.session, key);
          downloadFile(new Blob([bytes], { type: "application/octet-stream" }), "puls-" + today() + ".pulse");
          ctx.open(null);
          ctx.flash("Копия подготовлена. Сохраните файл и пароль отдельно");
        } finally {
          setSaving(false);
        }
      }}
    >
      <p>
        В копию войдут справочники, остатки, документы и оплаты. При восстановлении создаётся отдельное
        предприятие. Сотрудников потребуется добавить заново.
      </p>
      <Field
        label="Пароль копии, от 12 символов"
        name="key"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={200}
        required
      />
      <Field
        label="Повторите пароль"
        name="confirm"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={200}
        required
      />
      <p className="hint">
        Файл .pulse зашифрован и остаётся у вас. Восстановление доступно в меню предприятий. Без пароля копию
        открыть нельзя.
      </p>
    </Editor>
  );
}

export function Dialogs({ ctx, dialog }: { ctx: Context; dialog: Dialog }) {
  const [pending, setPending] = useState(false);
  const { type, id, prompt } = dialog;
  const close = () => ctx.open(null);
  if (type === "backup") return <BackupForm ctx={ctx} />;
  if (type === "confirm" && prompt)
    return (
      <Editor
        ctx={ctx}
        title={prompt.title}
        label={prompt.label}
        danger={["Удалить", "Архивировать"].includes(prompt.label)}
        onSubmit={prompt.action}
      >
        <p>{prompt.detail}</p>
      </Editor>
    );
  if (type === "sale" || type === "purchase" || type === "inventory" || type === "transfer" || type === "writeoff")
    return <DocumentForm ctx={ctx} dialog={dialog} />;
  if (type === "notifications")
    return (
      <Popup title="Уведомления" close={close}>
        <div className="dialog-body">
          <Alerts ctx={ctx} />
        </div>
      </Popup>
    );
  if (type === "profile" || (type === "companies" && !onPages)) return <Profile ctx={ctx} />;
  if (type === "companies" || type === "register" || type === "protect")
    return (
      <Popup
        title={type === "companies" ? "Предприятия" : type === "protect" ? "Настроить вход" : "Новое предприятие"}
        close={close}
        disabled={pending}
      >
        <Access
          enter={ctx.enter}
          onPending={setPending}
          current={"company" in ctx.session ? ctx.session : undefined}
          mode={type === "companies" ? undefined : type}
          back={close}
        />
      </Popup>
    );
  if (type === "help")
    return (
      <Popup title="Как работать в «Пульсе»" close={close}>
        <div className="dialog-body">
          {"company" in ctx.session && (
            <p>
              Для собственных операций создайте пустое предприятие через меню слева. Каждое предприятие хранится
              отдельно в этом браузере.
            </p>
          )}
          <ol className="guide">
            <li>
              <b>Заполните справочники.</b> В номенклатуре создайте категорию и товар. Добавьте склад, поставщика и
              клиента.
            </li>
            <li>
              <b>Примите товар.</b> Оформите заказ в «Закупках», откройте его и проведите поступление. Увидеть
              остатки можно в разделе «Склад».
            </li>
            <li>
              <b>Оформите продажу.</b> Выберите склад, клиента и товары. Проведение спишет запас и отразит выручку.
              Черновики можно удалить без движения товара.
            </li>
            <li>
              <b>Примите оплату.</b> Укажите сумму сразу или вернитесь к заказу позже. В финансах появится платёж,
              а в продажах уменьшится долг.
            </li>
            <li>
              <b>Сверьте отчёты.</b> Выберите период, товар и склад. «Товары» показывает продажи и поставки,
              «Остатки» — запас на конец дня. Текущий запас есть в таблице по складам.
            </li>
          </ol>
          <p className="hint">
            Доступные разделы определяет роль сотрудника. Уведомления ведут к товарам и заказам, которые требуют
            внимания.
          </p>
          <a
            className="text-button"
            href="https://github.com/mrakser7-alt/1c-enterprise-clone/blob/main/docs/demo.md"
            target="_blank"
            rel="noreferrer"
          >
            Подробный пример работы <ArrowRight size={16} />
          </a>
        </div>
      </Popup>
    );
  if (type === "productInfo") {
    const p = ctx.data.products.find((p) => p.id === id);
    if (p) {
      const stocks = ctx.can("GET /stock") ? ctx.data.stock : (ctx.data.report?.stock ?? []);
      return (
        <Popup title={p.name} subtitle={p.sku + " · " + p.category} close={close}>
          <div className="dialog-body">
            <dl className="details">
              <dt>Цена продажи</dt>
              <dd>{money(p.sale_price)}</dd>
              <dt>Цена закупки</dt>
              <dd>{money(p.purchase_price)}</dd>
              <dt>Минимальный запас</dt>
              <dd>
                {p.min_stock} {p.unit}
              </dd>
              <dt>В наличии</dt>
              <dd>
                <Badge tone={p.stock <= p.min_stock ? "amber" : "green"}>
                  {p.stock} {p.unit}
                </Badge>
              </dd>
            </dl>
            <ul className="detail-list">
              {ctx.data.warehouses.map((w) => (
                <li key={w.id}>
                  {w.name}
                  <b>
                    {stocks.find((s) => s.productId === id && s.warehouseId === w.id)?.quantity ?? 0} {p.unit}
                  </b>
                </li>
              ))}
            </ul>
            {ctx.can("GET /movements") && (
              <button
                className="text-button"
                onClick={() => ctx.navigate("warehouse", { tab: "journal", query: p.name })}
              >
                <ClipboardList size={16} />
                Журнал движений
              </button>
            )}
          </div>
          <div className="dialog-actions">
            {ctx.can("PATCH /products/:id") && (
              <button className="secondary small" onClick={() => ctx.open({ type: "product", id })}>
                <Pencil size={15} />
                Изменить
              </button>
            )}
            {ctx.can("POST /purchases") && (
              <button className="secondary small" onClick={() => ctx.open({ type: "purchase", productId: id })}>
                <Truck size={15} />
                Закупка
              </button>
            )}
            {ctx.can("POST /sales") && (
              <button
                className="primary small"
                onClick={() =>
                  ctx.open({
                    type: "sale",
                    productId: id,
                    warehouseId: stocks.find((s) => s.productId === id && s.quantity > 0)?.warehouseId,
                  })
                }
              >
                <ShoppingCart size={15} />
                Продажа
              </button>
            )}
            {!ctx.can("POST /purchases") && (
              <button className="primary small" onClick={close}>
                Готово
              </button>
            )}
          </div>
        </Popup>
      );
    }
  }
  if (type === "saleInfo" || type === "purchaseInfo") {
    const doc = (type === "saleInfo" ? ctx.data.sales : ctx.data.purchases).find((s) => s.id === id);
    if (doc) return <DocumentInfo ctx={ctx} doc={doc} />;
  }
  return <RecordForm ctx={ctx} dialog={dialog} />;
}
