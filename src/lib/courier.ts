import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./db";
import { normalizePhone } from "./format";
import { newLinkCode } from "./billing";
import { COURIER_COOKIE, COURIER_TTL_DAYS, signCourier, verifyCourier } from "./session";
import { sendToClient } from "./bot/send";
import { isDemo } from "./demo";

// Вход в приложение для всех: телефон → код → (новичку) имя и согласие.
// Курьеры из CRM попадают сразу в свой кабинет, новички — в каталог точек и велосипедов.

const CODE_TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const SIGNUP_COOKIE = "vb_signup";

export class CourierAuthError extends Error {}

const key = () => new TextEncoder().encode(process.env.SESSION_SECRET ?? "");

function hashCode(phone: string, code: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(`${phone}:${code}`).digest("hex");
}

export function checkPhone(raw: string): string {
  const phone = normalizePhone(raw);
  if (!/^\+7 \d{3} \d{3}-\d{2}-\d{2}$/.test(phone)) throw new CourierAuthError("Введите номер в формате +7 900 000-00-00");
  return phone;
}

/**
 * Отправка кода. Курьеру, подключённому к боту, код уходит в Telegram;
 * остальным — по SMS (шлюз подключается здесь). В демо-режиме код показывается на экране.
 */
export async function requestLoginCode(raw: string): Promise<{ via: "telegram" | "sms" | "demo"; demoCode?: string }> {
  const phone = checkPhone(raw);
  const recent = await db.loginCode.findMany({ where: { phone, createdAt: { gte: new Date(Date.now() - 60 * 60_000) } }, orderBy: { createdAt: "desc" } });
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < 45_000) throw new CourierAuthError("Код уже отправлен. Повторно — через минуту.");
  if (recent.length >= 6) throw new CourierAuthError("Слишком много попыток. Попробуйте через час.");

  const code = String(randomInt(1000, 10000));
  await db.loginCode.create({ data: { phone, codeHash: hashCode(phone, code), expiresAt: new Date(Date.now() + CODE_TTL_MS) } });
  if (isDemo()) return { via: "demo", demoCode: code };

  const client = await db.client.findFirst({ where: { phone } });
  if (client?.telegramChatId && !client.telegramChatId.startsWith("demo:")) {
    await sendToClient({ clientId: client.id, kind: "login", text: `Код входа в Велибери: <b>${code}</b>\nНикому его не сообщайте.` });
    return { via: "telegram" };
  }
  // TODO(SMS): отправка через SMS-шлюз (SMS.ru / SMSC / МТС Exolve).
  return { via: "sms" };
}

/** Проверка кода. Возвращает id клиента или null, если номер новый (нужна регистрация). */
export async function verifyLoginCode(raw: string, code: string): Promise<{ phone: string; clientId: number | null }> {
  const phone = checkPhone(raw);
  const row = await db.loginCode.findFirst({ where: { phone, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  if (!row) throw new CourierAuthError("Код устарел. Запросите новый.");
  if (row.attempts >= MAX_ATTEMPTS) throw new CourierAuthError("Слишком много неверных попыток. Запросите новый код.");
  const ok = timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(hashCode(phone, code.replace(/\D/g, ""))));
  if (!ok) {
    await db.loginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    throw new CourierAuthError("Неверный код");
  }
  await db.loginCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  const client = await db.client.findFirst({ where: { phone }, orderBy: { id: "asc" } });
  return { phone, clientId: client?.id ?? null };
}

const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** Номер подтверждён, но аккаунта ещё нет — помним это 15 минут, пока человек вводит имя. */
export async function rememberVerifiedPhone(phone: string) {
  const token = await new SignJWT({ phone }).setProtectedHeader({ alg: "HS256" }).setAudience("signup").setExpirationTime("15m").sign(key());
  (await cookies()).set(SIGNUP_COOKIE, token, cookieOpts(15 * 60));
}

export async function verifiedPhone(): Promise<string | null> {
  const token = (await cookies()).get(SIGNUP_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "signup" });
    return typeof payload.phone === "string" ? payload.phone : null;
  } catch {
    return null;
  }
}

export async function registerClient(fullName: string): Promise<number> {
  const phone = await verifiedPhone();
  if (!phone) throw new CourierAuthError("Подтвердите номер ещё раз");
  const existing = await db.client.findFirst({ where: { phone } });
  const client =
    existing ??
    (await db.client.create({ data: { fullName, phone, source: "app", botLinkCode: newLinkCode(), consentAt: new Date() } }));
  (await cookies()).delete(SIGNUP_COOKIE);
  return client.id;
}

export async function startCourierSession(clientId: number) {
  (await cookies()).set(COURIER_COOKIE, await signCourier({ cid: clientId }), cookieOpts(COURIER_TTL_DAYS * 24 * 3600));
}

export async function endCourierSession() {
  (await cookies()).delete(COURIER_COOKIE);
}

export async function getCourierId(): Promise<number | null> {
  return (await verifyCourier((await cookies()).get(COURIER_COOKIE)?.value))?.cid ?? null;
}

/** Текущий пользователь приложения; без сессии — на вход. */
export async function requireCourier() {
  const id = await getCourierId();
  const client = id ? await db.client.findUnique({ where: { id } }) : null;
  if (!client) redirect("/app/login");
  return client;
}
