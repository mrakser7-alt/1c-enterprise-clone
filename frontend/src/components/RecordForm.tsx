import { money, roleNames, roles, type Context, type Dialog } from "../lib/ui";
import { Field, Select, type Option } from "./Common";
import { Editor } from "./Editor";
import { methods } from "./DocumentForm";

export function RecordForm({ ctx, dialog }: { ctx: Context; dialog: Dialog }) {
  const { type, id } = dialog;
  const { categories, products, partners, warehouses, sales, employees } = ctx.data;
  const store = (path: string, data: FormData, numeric: string[] = []) => {
    const body = Object.fromEntries(
      [...data.entries()].map(([key, value]) => [key, numeric.includes(key) ? Number(value) : value]),
    );
    return ctx.save(
      id ? "PATCH" : "POST",
      id ? path + "/" + id : path,
      body,
      id ? "Изменения сохранены" : "Запись добавлена",
    );
  };
  if (type === "category") {
    const current = categories.find((c) => c.id === id);
    return (
      <Editor
        ctx={ctx}
        title={id ? "Изменить категорию" : "Новая категория"}
        onSubmit={(data) => store("/categories", data)}
      >
        <Field
          name="name"
          label="Название категории"
          defaultValue={current?.name}
          minLength={2}
          maxLength={80}
          required
        />
      </Editor>
    );
  }
  if (type === "product") {
    const current = products.find((p) => p.id === id);
    return (
      <Editor
        ctx={ctx}
        title={id ? "Изменить товар" : "Новый товар"}
        disabled={!categories.length}
        onSubmit={(data) => store("/products", data, ["sale_price", "purchase_price", "min_stock"])}
      >
        {!categories.length ? (
          <div className="hint">
            Для первого товара нужна категория.
            <button className="text-button" type="button" onClick={() => ctx.open({ type: "category" })}>
              Добавить категорию
            </button>
          </div>
        ) : (
          <>
            <Field
              name="name"
              label="Наименование"
              defaultValue={current?.name}
              minLength={2}
              maxLength={160}
              required
            />
            <div className="form-grid">
              <Field
                name="sku"
                label="Артикул"
                defaultValue={current?.sku}
                minLength={2}
                maxLength={40}
                required
              />
              <Select
                name="category"
                label="Категория"
                defaultValue={current?.category ?? ctx.filter.category}
                options={categories.map((c) => [c.name, c.name])}
                required
              />
              <Field
                name="purchase_price"
                label="Закупочная цена, ₽"
                type="number"
                defaultValue={current?.purchase_price ?? 0}
                min={0}
                step="0.01"
                required
              />
              <Field
                name="sale_price"
                label="Цена продажи, ₽"
                type="number"
                defaultValue={current?.sale_price ?? 0}
                min={0}
                step="0.01"
                required
              />
              <Field
                name="unit"
                label="Единица измерения"
                defaultValue={current?.unit ?? "шт."}
                maxLength={16}
                required
              />
              <Field
                name="min_stock"
                label="Минимальный запас"
                defaultValue={current?.min_stock ?? 0}
                min={0}
                max={1000000}
                type="number"
                step={1}
                required
              />
            </div>
            {!id && (
              <p className="hint">
                После создания карточки примите товар через «Закупки» или укажите начальный остаток через
                инвентаризацию.
              </p>
            )}
          </>
        )}
      </Editor>
    );
  }
  if (type === "warehouse") {
    const current = warehouses.find((w) => w.id === id);
    return (
      <Editor
        ctx={ctx}
        title={id ? "Изменить склад" : "Новый склад"}
        onSubmit={(data) => store("/warehouses", data)}
      >
        <Field label="Название" name="name" required minLength={2} maxLength={120} defaultValue={current?.name} />
        <Field
          label="Адрес"
          name="address"
          required
          minLength={2}
          maxLength={240}
          defaultValue={current?.address}
        />
        <Field
          label="Ответственный"
          name="responsible"
          required
          minLength={2}
          maxLength={100}
          defaultValue={current?.responsible}
        />
      </Editor>
    );
  }
  if (type === "partner") {
    const current = partners.find((p) => p.id === id);
    return (
      <Editor
        ctx={ctx}
        title={id ? "Изменить контрагента" : "Новый контрагент"}
        onSubmit={(data) => store("/partners", data)}
      >
        <Select
          label="Тип"
          name="type"
          options={[
            ["client", "Клиент"],
            ["supplier", "Поставщик"],
          ]}
          defaultValue={current?.type ?? ctx.filter.status}
        />
        <Field label="Название" name="name" minLength={2} maxLength={160} defaultValue={current?.name} required />
        <div className="form-grid">
          <Field
            label="ИНН"
            name="inn"
            inputMode="numeric"
            pattern="([0-9]{10}|[0-9]{12})"
            title="10 или 12 цифр"
            maxLength={12}
            defaultValue={current?.inn ?? ""}
          />
          <Field label="Телефон" name="phone" type="tel" maxLength={32} defaultValue={current?.phone ?? ""} />
        </div>
        <Field
          label="Электронная почта"
          name="email"
          type="email"
          maxLength={254}
          defaultValue={current?.email ?? ""}
        />
      </Editor>
    );
  }
  if (type === "employee") {
    const current = employees.find((e) => e.id === id);
    return (
      <Editor
        ctx={ctx}
        title={id ? "Доступ сотрудника" : "Новый сотрудник"}
        onSubmit={(data) =>
          id
            ? ctx.save(
                "PATCH",
                "/auth/users/" + id,
                { role: data.get("role"), active: data.get("active") === "on" },
                "Доступ обновлён",
              )
            : store("/auth/users", data)
        }
      >
        {current ? (
          <p>
            {current.name} · {current.email}
          </p>
        ) : (
          <>
            <Field label="Имя" name="name" required minLength={2} maxLength={100} autoComplete="off" />
            <Field
              label="Электронная почта"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
            />
            <Field
              label="Пароль, от 12 символов"
              name="password"
              type="password"
              minLength={12}
              maxLength={200}
              required
              autoComplete="new-password"
            />
          </>
        )}
        <Select
          label="Роль"
          name="role"
          options={roles.map((role) => [role, roleNames[role]] as Option)}
          defaultValue={current?.role ?? "manager"}
          required
        />
        {current && (
          <label className="checkbox">
            <input type="checkbox" name="active" defaultChecked={current.active} />
            Разрешить вход в систему
          </label>
        )}
      </Editor>
    );
  }
  if (type === "expense") {
    return (
      <Editor
        ctx={ctx}
        title="Новый расход"
        label="Записать расход"
        onSubmit={(data) => store("/finances", data, ["amount"])}
      >
        <Field
          label="Категория"
          name="category"
          required
          minLength={2}
          maxLength={80}
          placeholder="Доставка, аренда или другая статья"
        />
        <Field label="Сумма, ₽" name="amount" type="number" min="0.01" step="0.01" required />
        <Field label="Описание" name="description" required minLength={2} maxLength={200} />
        <Field label="Номер документа" name="document" maxLength={100} />
      </Editor>
    );
  }
  const sale = sales.find((s) => s.id === id);
  if (type === "payment" && sale) {
    return (
      <Editor
        ctx={ctx}
        title={"Оплата · " + sale.number}
        label="Принять оплату"
        disabled={!sale.debt}
        onSubmit={(data) =>
          ctx.save(
            "POST",
            "/sales/" + sale.id + "/payments",
            { amount: Number(data.get("amount")), method: data.get("method"), reference: data.get("reference") },
            "Оплата принята",
          )
        }
      >
        <p className="hint">
          Остаток долга <strong>{money(sale.debt)}</strong>
        </p>
        <Field
          label="Сумма оплаты, ₽"
          name="amount"
          type="number"
          required
          min="0.01"
          max={sale.debt}
          step="0.01"
          defaultValue={sale.debt}
        />
        <Select label="Способ оплаты" name="method" options={methods} required />
        <Field label="Назначение или номер документа" name="reference" maxLength={100} />
      </Editor>
    );
  }
  return (
    <Editor ctx={ctx} title="Запись недоступна" disabled onSubmit={async () => {}}>
      Обновите список документов.
    </Editor>
  );
}
