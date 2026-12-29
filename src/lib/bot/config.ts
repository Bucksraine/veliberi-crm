import { isDemo } from "../demo";

export const BOT_USERNAME = "veliberi_rent_bot";

export function privateChatId(value: string | undefined | null): string | null {
  return value && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value)) ? value : null;
}

export type TelegramPolicy =
  | { mode: "off" }
  | { mode: "test" | "live"; allowedChats: ReadonlySet<string> | null; adminChatId: string | null; dailyLimit: number };

export type ActiveTelegramPolicy = Exclude<TelegramPolicy, { mode: "off" }>;

export function telegramPolicy(): TelegramPolicy {
  if (isDemo() || process.env.CRM_REDUCED_RELEASE === "1") return { mode: "off" };
  const mode = process.env.TELEGRAM_MODE ?? "off";
  if (mode === "test") {
    const chat = privateChatId(process.env.TELEGRAM_TEST_CHAT_ID);
    return chat ? { mode, allowedChats: new Set([chat]), adminChatId: chat, dailyLimit: 10 } : { mode: "off" };
  }
  if (mode !== "live") return { mode: "off" };
  const raw = process.env.TELEGRAM_ALLOWED_CHAT_IDS?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];
  if (raw.some((id) => !privateChatId(id))) return { mode: "off" };
  if (!raw.length && process.env.TELEGRAM_ALLOW_ALL !== "1") return { mode: "off" };
  const dailyLimit = Number(process.env.TELEGRAM_DAILY_LIMIT ?? "20");
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 2000) return { mode: "off" };
  return { mode, allowedChats: raw.length ? new Set(raw) : null, adminChatId: privateChatId(process.env.TELEGRAM_ADMIN_CHAT_ID), dailyLimit };
}

export function clientChatAllowed(policy: TelegramPolicy, chat: string | null): chat is string {
  return policy.mode !== "off" && !!privateChatId(chat) && (policy.allowedChats === null || policy.allowedChats.has(chat!));
}
