"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { DomainError, newLinkCode } from "@/lib/billing";
import {
  CourierAuthError,
  endCourierSession,
  registerClient,
  rememberVerifiedPhone,
  requestLoginCode,
  requireCourier,
  startCourierSession,
  verifyLoginCode,
} from "@/lib/courier";
import { cancelPaymentIntent, confirmPaymentIntent, createPaymentIntent } from "@/lib/payments";
import { isDemo } from "@/lib/demo";
import { normalizeTgUsername, TG_USERNAME_RE } from "@/lib/format";

export type AppResult<T = unknown> = { ok: true; data?: T } | { ok: false; error: string; fields?: Record<string, string> };

function fail(e: unknown): AppResult<never> {
  if (e instanceof CourierAuthError || e instanceof DomainError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const i of e.issues) fields[String(i.path[0])] ??= i.message;
    return { ok: false, error: Object.values(fields)[0] ?? "Проверьте поля", fields };
  }
  console.error(e);
  return { ok: false, error: "Что-то пошло не так. Попробуйте ещё раз." };
}

// ── Вход ──────────────────────────────────────────────

export async function sendCodeAction(phone: string): Promise<AppResult<{ via: string; demoCode?: string }>> {
  try {
    return { ok: true, data: await requestLoginCode(phone) };
  } catch (e) {
    return fail(e);
  }
}

export async function checkCodeAction(phone: string, code: string): Promise<AppResult<{ needName: boolean }>> {
  try {
    const { phone: p, clientId } = await verifyLoginCode(phone, code);
    if (clientId) {
      await startCourierSession(clientId);
      return { ok: true, data: { needName: false } };
    }
    await rememberVerifiedPhone(p);
    return { ok: true, data: { needName: true } };
  } catch (e) {
    return fail(e);
  }
}

export async function registerAction(name: string, consent: boolean): Promise<AppResult> {
  try {
    const fullName = z.string().trim().min(2, "Как к вам обращаться?").max(80).parse(name);
    if (!consent) return { ok: false, error: "Нужно согласие на обработку персональных данных" };
    await startCourierSession(await registerClient(fullName));
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Быстрый вход на демо-стенде — чтобы показать оба сценария без SMS. */
export async function demoLoginAction(kind: "rider" | "debtor" | "guest"): Promise<AppResult> {
  if (!isDemo()) return { ok: false, error: "Недоступно" };
  try {
    let client;
    if (kind === "guest") {
      const phone = "+7 900 000-00-01";
      client =
        (await db.client.findFirst({ where: { phone } })) ??
        (await db.client.create({ data: { fullName: "Гость Велибери", phone, source: "app", botLinkCode: newLinkCode(), consentAt: new Date() } }));
    } else {
      client = await db.client.findFirst({ where: { fullName: kind === "debtor" ? "Алишер Каримов" : "Тимур Абдуллаев" } });
    }
    if (!client) return { ok: false, error: "Демо-клиент не найден" };
    await startCourierSession(client.id);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function logoutAction() {
  await endCourierSession();
  redirect("/app/login");
}

// ── Оплата ────────────────────────────────────────────

export async function startPaymentAction(method: "sbp" | "card" | "saved_card", saveCard: boolean): Promise<AppResult<{ redirect: string }>> {
  const me = await requireCourier();
  try {
    const res = await createPaymentIntent(me.id, z.enum(["sbp", "card", "saved_card"]).parse(method), !!saveCard);
    revalidatePath("/app", "layout");
    return { ok: true, data: { redirect: res.redirect } };
  } catch (e) {
    return fail(e);
  }
}

export async function confirmBankAction(id: string): Promise<AppResult> {
  const me = await requireCourier();
  try {
    await confirmPaymentIntent(id, me.id);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelBankAction(id: string) {
  const me = await requireCourier();
  await cancelPaymentIntent(id, me.id);
  redirect("/app/pay");
}

export async function setAutopayAction(on: boolean): Promise<AppResult> {
  const me = await requireCourier();
  if (on && !me.cardToken) return { ok: false, error: "Сначала оплатите картой с галочкой «Сохранить карту»" };
  await db.client.update({ where: { id: me.id }, data: { autopay: on } });
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function removeCardAction(): Promise<AppResult> {
  const me = await requireCourier();
  await db.client.update({ where: { id: me.id }, data: { cardToken: null, cardMask: null, autopay: false } });
  revalidatePath("/app", "layout");
  return { ok: true };
}

// ── Профиль ───────────────────────────────────────────

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null);

const profileSchema = z.object({
  fullName: z.string().trim().min(2, "Укажите имя").max(120),
  telegramUsername: z
    .string()
    .optional()
    .transform(normalizeTgUsername)
    .refine((v) => v === null || TG_USERNAME_RE.test(v), "Telegram: латиница, цифры и _, от 5 символов"),
  whatsapp: opt(40),
  max: opt(60),
  vk: opt(100),
  instagram: opt(100),
  inn: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{10}$|^\d{12}$/.test(v), "ИНН — 10 или 12 цифр")
    .transform((v) => v || null),
  bankName: opt(120),
  bankBik: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{9}$/.test(v), "БИК — 9 цифр")
    .transform((v) => v || null),
  bankAccount: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, ""))
    .refine((v) => !v || /^\d{20}$/.test(v), "Счёт — 20 цифр")
    .transform((v) => v || null),
});

export async function saveProfileAction(input: z.input<typeof profileSchema>): Promise<AppResult> {
  const me = await requireCourier();
  try {
    await db.client.update({ where: { id: me.id }, data: profileSchema.parse(input) });
    revalidatePath("/app", "layout");
    return { ok: true };
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "P2002") return { ok: false, error: "Этот Telegram уже привязан к другому аккаунту" };
    return fail(e);
  }
}

// ── Заявка на аренду ──────────────────────────────────

export async function createRequestAction(input: { pointId: number; modelId?: number; tariffId: number; comment?: string }): Promise<AppResult> {
  const me = await requireCourier();
  try {
    const d = z
      .object({
        pointId: z.number().int().positive({ message: "Выберите точку" }),
        modelId: z.number().int().positive().optional(),
        tariffId: z.number().int().positive({ message: "Выберите тариф" }),
        comment: z.string().trim().max(500).default(""),
      })
      .parse(input);
    if (await db.rentalRequest.findFirst({ where: { clientId: me.id, status: "NEW" } })) {
      return { ok: false, error: "У вас уже есть заявка — мы скоро свяжемся" };
    }
    await db.rentalRequest.create({ data: { clientId: me.id, ...d } });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelRequestAction(id: number): Promise<AppResult> {
  const me = await requireCourier();
  await db.rentalRequest.updateMany({ where: { id, clientId: me.id, status: "NEW" }, data: { status: "CANCELED" } });
  revalidatePath("/", "layout");
  return { ok: true };
}
