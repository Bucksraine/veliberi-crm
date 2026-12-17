import { Api } from "grammy";
import { db } from "../db";
import type { InlineMarkup } from "./messages";
import { isDemo } from "../demo";

let api: Api | null = null;

export function botEnabled(): boolean {
  return !isDemo() && !!process.env.TELEGRAM_BOT_TOKEN;
}

function getApi(): Api | null {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!botEnabled() || !token) return null;
  api ??= new Api(token);
  return api;
}

type ReplyMarkup = InlineMarkup;

/**
 * Отправка сообщения курьеру с записью в журнал. Если токена нет или курьер не подключён —
 * сообщение фиксируется как SIMULATED: CRM продолжает работать, а журнал показывает, что ушло бы.
 */
export async function sendToClient(opts: {
  clientId: number;
  chargeId?: number;
  kind: string;
  text: string;
  buttons?: ReplyMarkup;
  now?: Date;
}) {
  const client = await db.client.findUnique({ where: { id: opts.clientId }, select: { telegramChatId: true } });
  const api = getApi();
  let status = "SIMULATED";
  let error: string | null = null;
  // Чаты демо-данных («demo:…») никогда не уходят в настоящий Telegram.
  const chatId = client?.telegramChatId;
  const realChat = chatId && !chatId.startsWith("demo:") ? chatId : null;
  if (api && realChat) {
    try {
      await api.sendMessage(realChat, opts.text, { parse_mode: "HTML", reply_markup: opts.buttons });
      status = "SENT";
    } catch (e) {
      status = "FAILED";
      error = e instanceof Error ? e.message.slice(0, 300) : String(e);
    }
  } else if (!client?.telegramChatId) {
    error = "Курьер не подключён к боту";
  }
  return db.botMessage.create({
    data: {
      clientId: opts.clientId,
      chargeId: opts.chargeId,
      kind: opts.kind,
      text: opts.text,
      status,
      error,
      createdAt: opts.now ?? new Date(),
    },
  });
}

export async function sendToAdmin(text: string, now = new Date()) {
  const api = getApi();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
  let status = "SIMULATED";
  let error: string | null = null;
  if (api && chatId) {
    try {
      await api.sendMessage(chatId, text, { parse_mode: "HTML" });
      status = "SENT";
    } catch (e) {
      status = "FAILED";
      error = e instanceof Error ? e.message.slice(0, 300) : String(e);
    }
  }
  return db.botMessage.create({ data: { kind: "admin", text, status, error, createdAt: now } });
}
