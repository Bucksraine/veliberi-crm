import "server-only";
import { db } from "./db";
const DEFAULT_REQUISITES = "[Реквизиты Велибери]";
const DEFAULT_CITY = "г. Москва";

const KEYS = ["company.requisites", "company.city", "company.hotline", "company.supportTelegram"];

/** Реквизиты для договора и контакты поддержки. Меняются на экране «Telegram-бот» в CRM. */
export async function companySettings() {
  const rows = await db.setting.findMany({ where: { key: { in: KEYS } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return {
    requisites: get("company.requisites") || DEFAULT_REQUISITES,
    city: get("company.city") || DEFAULT_CITY,
    // Горячая линия: пока не задана — в приложении кнопки звонка нет.
    hotline: get("company.hotline") || "",
    supportTelegram: get("company.supportTelegram") || process.env.TELEGRAM_BOT_USERNAME || "",
  };
}
