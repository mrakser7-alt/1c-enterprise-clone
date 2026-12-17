import { createReader } from "./client.js";
import { createBot, parseIds } from "./menu.js";

const token = process.env.BOT_TOKEN?.trim();
const apiUrl = (process.env.API_URL ?? "http://127.0.0.1:4000/api").replace(/\/+$/, "");
const apiEmail = process.env.BOT_API_EMAIL?.trim();
const apiPassword = process.env.BOT_API_PASSWORD;

if (!token || token.startsWith("replace_with_")) throw new Error("BOT_TOKEN is required");
const allowedUserIds = parseIds(process.env.ALLOWED_USER_IDS);

const apiGet = createReader(apiUrl, apiEmail, apiPassword);
const bot = createBot(token, allowedUserIds, apiGet);
bot.catch(() => console.error("Telegram bot update failed"));
bot.start({ onStart: () => console.log("Telegram bot started") });
