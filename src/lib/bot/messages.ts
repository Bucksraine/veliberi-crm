import { fmtDayMonthLong, plural } from "../dates";
import { rub } from "../money";
import { periodWords } from "../billing";

// Тексты сообщений бота. Разметка — Telegram HTML (только <b>), переносы — \n.

export function firstName(fullName: string): string {
  // В базе ФИО хранится как «Фамилия Имя Отчество» (договор) или «Имя Фамилия» (старые записи).
  const parts = fullName.trim().split(/\s+/);
  if (parts.length >= 3) return parts[1];
  return parts[0] ?? fullName;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function beforeText(p: { name: string; bike: string; amount: number; dueAt: Date; tariffCode: string }) {
  return (
    `Привет, ${esc(firstName(p.name))}! 👋\n` +
    `Завтра, <b>${fmtDayMonthLong(p.dueAt)}</b>, оплата аренды <b>${esc(p.bike)}</b> — <b>${rub(p.amount)}</b> ${periodWords(p.tariffCode).for}.`
  );
}

export function dueText(p: { name: string; bike: string; amount: number; tariffCode: string }) {
  return (
    `${esc(firstName(p.name))}, сегодня день оплаты аренды <b>${esc(p.bike)}</b> — ` +
    `<b>${rub(p.amount)}</b> ${periodWords(p.tariffCode).for}.`
  );
}

export function overdueText(p: { name: string; bike: string; debt: number; days: number }) {
  return (
    `${esc(firstName(p.name))}, оплата за <b>${esc(p.bike)}</b> просрочена на ${p.days} ${plural(p.days, "день", "дня", "дней")}. ` +
    `Долг — <b>${rub(p.debt)}</b>. Оплати сегодня, чтобы не начислялись пени.`
  );
}

export function adminDigestText(threshold: number, rows: { name: string; bike: string; debt: number; days: number }[]) {
  const lines = rows.map((r) => `• ${esc(r.name)} · ${esc(r.bike)} — ${rub(r.debt)}, ${r.days} ${plural(r.days, "день", "дня", "дней")}`);
  return `<b>Долг больше ${threshold} ${plural(threshold, "дня", "дней", "дней")}</b>\n${lines.join("\n")}`;
}

export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };
export type InlineMarkup = { inline_keyboard: InlineButton[][] };

/**
 * Кнопки под напоминанием. Есть ссылка СБП — «Оплатить по СБП» сразу открывает банк;
 * нет — «Оплатить» присылает реквизиты текстом.
 */
export const PAY_BUTTONS = (chargeId: number, sbpLink?: string | null): InlineMarkup => ({
  inline_keyboard: [
    [
      sbpLink ? { text: "Оплатить по СБП", url: sbpLink } : { text: "Оплатить", callback_data: `pay:${chargeId}` },
      { text: "Уже оплатил", callback_data: `paid:${chargeId}` },
    ],
  ],
});

/** Ответ на «Оплатить»: сумма, номер велосипеда для комментария и инструкция администратора. */
export function payText(p: { amount: number; bike: string; instructions: string; hasLink: boolean }) {
  return (
    `К оплате: <b>${rub(p.amount)}</b> за <b>${esc(p.bike)}</b>.\n` +
    (p.hasLink ? "Нажмите «Оплатить по СБП» — откроется приложение банка. Или отсканируйте QR с другого устройства.\n" : "") +
    `В комментарии к платежу укажите <b>${esc(p.bike)}</b>.\n\n${esc(p.instructions)}\n\nПосле оплаты нажмите «Уже оплатил».`
  );
}

export function botLink(code: string): string {
  const username = process.env.TELEGRAM_BOT_USERNAME || "velibery_pay_bot";
  return `https://t.me/${username}?start=${code}`;
}
