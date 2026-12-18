import { fmtDayMonthLong, plural } from "../dates";
import { rub } from "../money";
import { BOT_USERNAME } from "./config";
import type { Balance } from "../balance";

export const escapeTelegram = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function beforeText(p: { bike: string; amount: number; dueAt: Date; paidPeriodEnds?: boolean }) {
  const first = p.paidPeriodEnds ? `Завтра, ${fmtDayMonthLong(p.dueAt)}, заканчивается оплаченный период аренды ${escapeTelegram(p.bike)}.` : "";
  return first
    ? `${first} Следующий период — <b>${rub(p.amount)}</b>.`
    : `Завтра, ${fmtDayMonthLong(p.dueAt)}, оплата аренды ${escapeTelegram(p.bike)} — <b>${rub(p.amount)}</b>.`;
}

export function dueText(p: { bike: string; amount: number }) {
  return `Сегодня срок оплаты аренды ${escapeTelegram(p.bike)}. Остаток к оплате — <b>${rub(p.amount)}</b>.`;
}

export function balanceText(balance: Balance) {
  return `Аренда — ${rub(balance.rent)}. Штрафы — ${rub(balance.penalties)}.` +
    (balance.opening ? ` Начальный долг — ${rub(balance.opening)}.` : "");
}

export function overdueText(p: { bike: string; debt: number; days?: number; balance?: Balance }) {
  const age = p.days === undefined ? "" : ` на ${p.days} ${plural(p.days, "день", "дня", "дней")}`;
  if (!p.balance) return `Оплата аренды ${escapeTelegram(p.bike)} просрочена${age}. Остаток долга — <b>${rub(p.debt)}</b>.`;
  const detail = p.balance.penalties || p.balance.opening
    ? `Задолженность по договору ${escapeTelegram(p.bike)}.`
    : `Оплата аренды ${escapeTelegram(p.bike)} просрочена${age}.`;
  return `${detail} ${balanceText(p.balance)} Всего к оплате — <b>${rub(p.debt)}</b>.`;
}

export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };
export type InlineMarkup = { inline_keyboard: InlineButton[][] };

export function paymentButtons(chargeId: number, kind: "charge" | "debt", sbpLink?: string | null): InlineMarkup {
  return { inline_keyboard: [[
    sbpLink ? { text: "Оплатить по СБП", url: sbpLink } : { text: "Как оплатить", callback_data: `pay:${kind}:${chargeId}` },
    { text: "Я уже оплатил", callback_data: `paid:${kind}:${chargeId}` },
  ]] };
}

export function payText(amount: number, bike: string, sbpLink: string | null, balance?: Balance) {
  return `К оплате за ${escapeTelegram(bike)} — <b>${rub(amount)}</b>.\n` +
    (balance ? balanceText(balance) + "\n" : "") +
    (sbpLink ? "Для оплаты воспользуйтесь кнопкой СБП." : "Реквизиты для оплаты уточните у оператора Велибери.");
}

export const botHome = `https://t.me/${BOT_USERNAME}`;
