import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const target = new URL("../.env", import.meta.url);
if (existsSync(target)) {
  console.log("Файл .env уже есть. Сохранил действующие настройки.");
} else {
  const secret = () => randomBytes(32).toString("base64url");
  const template = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const contents = template.replace(
    /^(JWT_SECRET|ADMIN_PASSWORD|POSTGRES_PASSWORD)=.*$/gm,
    (_, key) => key + "=" + secret(),
  );
  writeFileSync(target, contents, { flag: "wx", mode: 0o600 });
  console.log("Создан локальный .env. Для входа используйте ADMIN_EMAIL и ADMIN_PASSWORD из этого файла.");
}
