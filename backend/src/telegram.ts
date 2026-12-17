import type { Report } from "./ledger/analytics.js";
import { ApiError, type Product, type Sale } from "./ledger/model.js";
import type { Operation } from "./ledger/contract.js";

export const telegramScope = "telegram:read";
export function isTelegramReader(email: string) {
  return email.toLowerCase() === process.env.BOT_API_EMAIL?.trim().toLowerCase();
}

// Apply the service account restriction before executing any operation.
// The bot receives only the fields needed by its three views.
export function checkReaderAccess(method: string, path: string) {
  if (method !== "GET" || !["/reports", "/products", "/sales"].includes(path))
    throw new ApiError(403, "Эта учётная запись предназначена только для чтения сводок в Telegram");
}

export function forTelegram(key: Operation, result: unknown) {
  switch (key) {
    case "GET /products":
      return (result as Product[]).map(({ name, sale_price, stock, unit }) => ({ name, sale_price, stock, unit }));
    case "GET /sales":
      return (result as Sale[])
        .filter((s) => s.status === "completed")
        .slice(0, 5)
        .map(({ number, status, total, debt, createdAt, completedAt }) => ({
          number,
          status,
          total,
          debt,
          createdAt,
          completedAt,
        }));
    case "GET /reports": {
      const { period, summary, stockSummary } = result as Report;
      const { revenue, received, income, expenses, debt, salesCount } = summary;
      const { units, lowStockCount } = stockSummary;
      return {
        period,
        summary: { revenue, received, income, expenses, debt, salesCount },
        stockSummary: { units, lowStockCount },
      };
    }
    default:
      throw new ApiError(403, "Доступ закрыт");
  }
}
