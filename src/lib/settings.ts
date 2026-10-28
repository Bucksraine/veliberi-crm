import "server-only";
import { db } from "./db";
import { DEFAULT_CITY, DEFAULT_REQUISITES } from "./contractText";

/** Реквизиты для договора. Меняются на экране «Telegram-бот → Реквизиты» или напрямую в таблице Setting. */
export async function companySettings() {
  const rows = await db.setting.findMany({ where: { key: { in: ["company.requisites", "company.city"] } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return { requisites: get("company.requisites") || DEFAULT_REQUISITES, city: get("company.city") || DEFAULT_CITY };
}
