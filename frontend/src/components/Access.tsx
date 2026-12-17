import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Building2, Database, Globe, Plus, ShieldCheck, Upload } from "lucide-react";
import { onPages, serverLogin, type Session } from "../lib/client";
import { messageOf } from "../lib/ui";
import type { Company } from "../browser/storage";
import type { LocalSession } from "../browser/accounts";
import { Brand, Field } from "./Common";

export function Access({
  enter,
  reason = "",
  current,
  mode,
  back,
  onPending,
}: {
  enter: (session: Session) => void;
  reason?: string;
  current?: LocalSession;
  mode?: "register" | "protect";
  back?: () => void;
  onPending?: (state: boolean) => void;
}) {
  type Step = "list" | "local" | "server" | "register" | "protect" | "restore";
  const [step, setStep] = useState<Step>(mode ?? (onPages ? "list" : "server"));
  const [company, setCompany] = useState<Company>();
  const [companies, setCompanies] = useState<Company[]>();
  const [error, setError] = useState(reason);
  const [busy, setBusy] = useState(false);
  const register = step === "register" || step === "protect" || step === "restore";
  const to = (step: Step) => {
    setError("");
    setStep(step);
  };
  useEffect(() => {
    if (step === "list")
      import("../browser/storage")
        .then((m) => m.listCompanies())
        .then(setCompanies)
        .catch((e) => setError(messageOf(e)));
  }, [step]);
  const attempt = async (fn: () => Promise<Session>) => {
    setBusy(true);
    onPending?.(true);
    setError("");
    try {
      enter(await fn());
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(false);
      onPending?.(false);
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const field = (name: string) => String(values.get(name) ?? "");
    const email = field("email").trim(),
      password = field("password");
    void attempt(async () => {
      if (step === "server") return serverLogin(email, password, field("api"));
      const accounts = await import("../browser/accounts");
      if (step === "local") return accounts.signIn(company!.id, email, password);
      const owner = { name: field("name"), company: field("company"), email, password };
      if (step === "restore") {
        const file = values.get("copy");
        if (!(file instanceof File) || !file.size) throw new Error("Выберите файл копии");
        return (await import("../browser/backup")).restoreBackup(file, field("key"), owner);
      }
      return accounts.register(owner, step === "protect" ? current : undefined);
    });
  };
  const view = (
    <section className="access">
      {!back && <Brand />}
      {step === "list" ? (
        <>
          <h2>Выберите предприятие</h2>
          <p>Локальные базы доступны в этом браузере. Для совместной работы войдите на сервер предприятия.</p>
          {!companies && !error && <span>Открываем список…</span>}
          {companies?.map((c) => (
            <button
              key={c.id}
              className="company-pick"
              disabled={busy}
              onClick={() => {
                if (c.protected) {
                  setCompany(c);
                  to("local");
                } else void attempt(async () => (await import("../browser/accounts")).openExample());
              }}
            >
              <Building2 size={20} />
              <span>
                <b>{c.name}</b>
                <small>{c.protected ? "Вход по паролю" : "На этом устройстве"}</small>
              </span>
              <ArrowRight size={17} />
            </button>
          ))}
          <button className="secondary" disabled={busy} onClick={() => to("register")}>
            <Plus size={16} />
            Создать предприятие
          </button>
          <button className="secondary" disabled={busy} onClick={() => to("restore")}>
            <Upload size={16} />
            Восстановить из копии
          </button>
          <button className="secondary" disabled={busy} onClick={() => to("server")}>
            <Globe size={16} />
            Подключиться к серверу
          </button>
        </>
      ) : (
        <>
          {!mode && (
            <h2>
              {step === "restore"
                ? "Восстановление"
                : step === "register"
                  ? "Новое предприятие"
                  : step === "server"
                    ? "Вход на сервер"
                    : company?.name}
            </h2>
          )}
          <p>
            {step === "restore"
              ? "Откройте свою копию в отдельном предприятии. Задайте новое имя и данные администратора. Действующие базы останутся без изменений."
              : register
                ? step === "protect"
                  ? "Создайте вход владельца. Все текущие документы сохранятся. После этого можно добавлять сотрудников."
                  : "Создайте пустую базу и учётную запись администратора. Данные сохранятся в этом браузере."
                : step === "server" && onPages
                  ? "Укажите адрес API вашего предприятия. Данные для входа будут отправлены на этот сервер."
                  : "Войдите под своей учётной записью."}
          </p>
          <form key={step} onSubmit={submit}>
            {step === "restore" && (
              <>
                <Field label="Файл копии" name="copy" type="file" accept=".pulse" required />
                <Field
                  label="Пароль копии"
                  name="key"
                  type="password"
                  autoComplete="off"
                  minLength={12}
                  maxLength={200}
                  required
                />
              </>
            )}
            {register && (
              <>
                <Field
                  label="Название предприятия"
                  name="company"
                  required
                  minLength={2}
                  maxLength={100}
                  defaultValue={step === "protect" ? current?.company.name : ""}
                />
                <Field label="Имя администратора" name="name" required minLength={2} maxLength={100} />
              </>
            )}
            {step === "server" && onPages && (
              <Field
                label="Адрес сервера"
                name="api"
                type="url"
                required
                placeholder="https://erp.example.org/api"
              />
            )}
            <Field
              label="Электронная почта"
              name="email"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
            />
            <Field
              label={register ? "Пароль, от 12 символов" : "Пароль"}
              name="password"
              autoComplete={register ? "new-password" : "current-password"}
              required
              minLength={register ? 12 : 1}
              type="password"
              maxLength={200}
            />
            {error && (
              <div role="alert" className="alert">
                {error}
              </div>
            )}
            <button className="primary" type="submit" disabled={busy}>
              {register ? <ShieldCheck size={18} /> : <ArrowRight size={17} />}
              {busy
                ? "Подождите…"
                : step === "restore"
                  ? "Восстановить и открыть"
                  : step === "register"
                    ? "Создать и открыть"
                    : step === "protect"
                      ? "Настроить вход"
                      : "Войти"}
            </button>
          </form>
        </>
      )}
      {error && step === "list" && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      {(back || (onPages && step !== "list")) && (
        <button
          className="text-button"
          disabled={busy}
          onClick={() => {
            if (back && (step === "list" || mode)) back();
            else to("list");
          }}
        >
          <ArrowLeft size={16} />
          Назад
        </button>
      )}
      {step === "server" && !onPages && (
        <small>
          <Database size={15} />
          Учётные записи выдаёт администратор.
        </small>
      )}
    </section>
  );
  return back ? view : <div className="access-page">{view}</div>;
}
