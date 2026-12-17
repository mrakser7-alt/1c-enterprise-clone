import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { employeeSchema } from "./ledger/contract.js";
import { isTelegramReader } from "./telegram.js";

config({ path: fileURLToPath(new URL("../../.env", import.meta.url)), quiet: true });

export function adminSettings() {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
  if (!email && !password) return null;
  const result = employeeSchema.safeParse({ email, password, name: "Администратор", role: "admin" });
  if (!result.success || password?.startsWith("replace_with_"))
    throw new Error(
      "Specify a valid ADMIN_EMAIL and a unique ADMIN_PASSWORD (12 or more characters, up to 72 bytes)",
    );
  if (isTelegramReader(result.data.email))
    throw new Error("Use different accounts for the administrator and Telegram");
  return result.data;
}
