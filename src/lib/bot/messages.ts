import { fmtDayMonthLong, plural } from "../dates";
import { rub } from "../money";
import { BOT_USERNAME } from "./config";

export const escapeTelegram = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function beforeText(p: { bike: string; amount: number; dueAt: Date }) {
  return `Завтра, ${fmtDayMonthLong(p.dueAt)}, оплата аренды ${escapeTelegram(p.bike)} — <b>${rub(p.amount)}</b>.`;
}

export function dueText(p: { bike: string; amount: number }) {
  return `Сегодня срок оплаты аренды ${escapeTelegram(p.bike)}. Остаток к оплате — <b>${rub(p.amount)}</b>.`;
}

export function overdueText(p: { bike: string; debt: number; days?: number }) {
  const age = p.days === undefined ? "" : ` на ${p.days} ${plural(p.days, "день", "дня", "дней")}`;
  return `Оплата аренды ${escapeTelegram(p.bike)} просрочена${age}. Остаток долга — <b>${rub(p.debt)}</b>.`;
}

export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };
export type InlineMarkup = { inline_keyboard: InlineButton[][] };

export function paymentButtons(chargeId: number, kind: "charge" | "debt", sbpLink?: string | null): InlineMarkup {
  return { inline_keyboard: [[
    sbpLink ? { text: "Оплатить по СБП", url: sbpLink } : { text: "Как оплатить", callback_data: `pay:${kind}:${chargeId}` },
    { text: "Я уже оплатил", callback_data: `paid:${kind}:${chargeId}` },
  ]] };
}

export function payText(amount: number, bike: string, sbpLink: string | null) {
  return `К оплате за ${escapeTelegram(bike)} — <b>${rub(amount)}</b>.\n` +
    (sbpLink ? "Для оплаты воспользуйтесь кнопкой СБП." : "Реквизиты для оплаты уточните у оператора Велибери.");
}

export const botHome = `https://t.me/${BOT_USERNAME}`;
