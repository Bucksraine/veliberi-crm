"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { DomainError, importRental, issueBike, MAX_RUBLES, recordPayment, returnBike } from "@/lib/billing";
import { sqliteWrite as billingTransaction } from "@/lib/sqlite-write";
import { remindNow } from "@/lib/bot/reminders";
import { approveTelegramLink, issueTelegramLink, revokeTelegramLinks } from "@/lib/bot/links";
import { normalizePassport, normalizePhone, normalizeTgUsername, TG_USERNAME_RE } from "@/lib/format";
import { Prisma } from "@prisma/client";
import { syncLock } from "@/lib/payments";
import { decodeQr, isValidPayLink, removeSbp, saveSbp, saveSbpLink, SBP_MAX_BYTES, SBP_MIME } from "@/lib/sbp";
import { WAREHOUSE } from "@/lib/geo";
import { isDemo } from "@/lib/demo";
import { addManualPenalty, correctPenalty } from "@/lib/penalties";
import { MANUAL_PENALTIES, type ManualPenaltyCode } from "@/lib/penalty-catalog";

export type ActionResult<T = unknown> = { ok: true; data?: T } | { ok: false; error: string; fields?: Record<string, string> };

function fail(e: unknown): ActionResult<never> {
  if (e instanceof DomainError) return { ok: false, error: e.message };
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && String(e.meta?.target).includes("telegramUsername")) {
    const msg = "Этот Telegram уже указан у другого клиента";
    return { ok: false, error: msg, fields: { telegramUsername: msg } };
  }
  if (e instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const i of e.issues) fields[String(i.path[0])] ??= i.message;
    return { ok: false, error: "Проверьте поля формы", fields };
  }
  console.error(e);
  return { ok: false, error: "Не удалось сохранить. Попробуйте ещё раз." };
}

const refreshAll = () => revalidatePath("/", "layout");

const person = {
  fullName: z.string().trim().min(5, "Укажите ФИО полностью").max(120),
  passport: z
    .string()
    .transform(normalizePassport)
    .refine((v) => /^\d{2} \d{2} \d{6}$/.test(v), "Серия и номер: 10 цифр"),
  phone: z
    .string()
    .transform(normalizePhone)
    .refine((v) => /^\+7 \d{3} \d{3}-\d{2}-\d{2}$/.test(v), "Телефон в формате +7 900 000-00-00"),
  telegramUsername: z
    .string()
    .optional()
    .transform(normalizeTgUsername)
    .refine((v) => v === null || TG_USERNAME_RE.test(v), "Username: латиница, цифры и _, от 5 символов"),
};

const issueSchema = z.object({
  clientId: z.coerce.number().int().positive().optional(),
  ...person,
  registrationAddress: z.string().trim().max(250).optional(),
  bikeId: z.coerce.number().int().positive({ message: "Выберите велосипед" }),
  tariffId: z.coerce.number().int().positive({ message: "Выберите тариф" }),
  paidNow: z.boolean(),
  method: z.enum(["cash", "card", "transfer"]).default("cash"),
});

export async function issueBikeAction(input: z.input<typeof issueSchema>): Promise<ActionResult<{ contractId: number; number: number; bikeCode: string; clientId: number }>> {
  const s = await requireSession();
  try {
    const data = issueSchema.parse(input);
    const res = await issueBike({ ...data, by: s.name, actorId: s.uid });
    refreshAll();
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

const dateField = z.iso.date("Укажите дату").transform((value) => new Date(`${value}T00:00:00+03:00`));
const optionalDate = z.union([dateField, z.literal("")]).transform((value) => value || null);
const rentalImportSchema = z.object({
  ...person,
  bikeId: z.number().int().positive("Выберите велосипед"),
  tariffId: z.number().int().positive("Выберите тариф"),
  sourceNumber: z.string().trim().max(80),
  startAt: dateField,
  paidFrom: optionalDate,
  paidThrough: optionalDate,
  price: z.number().int().positive().max(MAX_RUBLES),
  periodDays: z.number().int().min(1).max(3660),
  openingDebt: z.number().int().min(0).max(MAX_RUBLES),
  openingDueAt: optionalDate,
  nextChargeAt: dateField,
});

export async function importRentalAction(input: z.input<typeof rentalImportSchema>): Promise<ActionResult<{ clientId: number }>> {
  const operator = await requireSession();
  try {
    const data = rentalImportSchema.parse(input);
    const result = await importRental({ ...data, by: operator.name, actorId: operator.uid });
    refreshAll();
    return { ok: true, data: { clientId: result.clientId } };
  } catch (e) {
    return fail(e);
  }
}

const paySchema = z.object({
  chargeId: z.coerce.number().int().positive(),
  amount: z.number().int("Сумма в целых рублях").positive("Сумма должна быть больше нуля").max(MAX_RUBLES),
  method: z.enum(["cash", "card", "transfer"]),
  requestId: z.uuid(),
});

export async function recordPaymentAction(input: z.input<typeof paySchema>): Promise<ActionResult> {
  const s = await requireSession();
  try {
    const d = paySchema.parse(input);
    const result = await recordPayment(d.chargeId, d.amount, d.method, s.name, undefined, { requestId: d.requestId, actorId: s.uid });
    // Состояние демо-трекера обновляется независимо от уже проведённого платежа.
    if (!result.replayed) await syncLock(result.bikeId).catch((error) => console.error("Синхронизация блокировки", error));
    refreshAll();
    return { ok: true };
  } catch (e) {
    if (e instanceof DomainError || e instanceof z.ZodError) return fail(e);
    console.error("Регистрация оплаты", e);
    throw new Error("Не удалось подтвердить результат оплаты");
  }
}

const penaltyFields = {
  contractId: z.number().int().positive(),
  basis: z.string().trim().min(1, "Укажите основание").max(500),
  requestId: z.uuid(),
};
const addPenaltySchema = z.object({
  ...penaltyFields,
  code: z.enum(Object.keys(MANUAL_PENALTIES) as [ManualPenaltyCode, ...ManualPenaltyCode[]]),
  occurredAt: dateField,
});
const correctPenaltySchema = z.object({
  ...penaltyFields,
  penaltyId: z.number().int().positive(),
  amount: z.number().int().nonnegative().max(MAX_RUBLES),
  expectedAmount: z.number().int().positive().max(MAX_RUBLES),
});

export async function addManualPenaltyAction(input: z.input<typeof addPenaltySchema>): Promise<ActionResult> {
  const operator = await requireSession();
  try {
    await addManualPenalty(addPenaltySchema.parse(input), operator);
    refreshAll();
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError || error instanceof z.ZodError) return fail(error);
    throw new Error("Не удалось подтвердить начисление штрафа");
  }
}

export async function correctPenaltyAction(input: z.input<typeof correctPenaltySchema>): Promise<ActionResult> {
  const operator = await requireSession();
  try {
    await correctPenalty(correctPenaltySchema.parse(input), operator);
    refreshAll();
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError || error instanceof z.ZodError) return fail(error);
    throw new Error("Не удалось подтвердить корректировку штрафа");
  }
}

export async function returnBikeAction(bikeId: number, contractId?: number): Promise<ActionResult> {
  const operator = await requireSession();
  try {
    const id = z.number().int().positive().parse(bikeId);
    const expected = z.number().int().positive().parse(contractId);
    await returnBike(id, undefined, { id: operator.uid, name: operator.name, contractId: expected });
    await syncLock(id).catch((error) => console.error("Синхронизация блокировки", error));
    refreshAll();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function remindAction(contractId: number): Promise<ActionResult<{ status: string }>> {
  await requireSession();
  try {
    const msg = await remindNow(z.number().int().positive().parse(contractId));
    if (msg.status === "NO_BALANCE") return { ok: false, error: "По договору нет неоплаченных начислений" };
    if (msg.status === "UNAVAILABLE") return { ok: false, error: "Отправка недоступна для этого арендатора" };
    refreshAll();
    return { ok: true, data: { status: msg.status } };
  } catch (e) {
    return fail(e);
  }
}

const clientSchema = z.object({ id: z.coerce.number().int().positive(), ...person, note: z.string().max(1000).default("") });

export async function updateClientAction(input: z.input<typeof clientSchema>): Promise<ActionResult> {
  await requireSession();
  try {
    const { id, ...data } = clientSchema.parse(input);
    await db.client.update({ where: { id }, data });
    refreshAll();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function createBotLinkAction(clientId: number): Promise<ActionResult<{ url: string; expiresAt: string }>> {
  const operator = await requireSession();
  try {
    const data = await issueTelegramLink(z.number().int().positive().parse(clientId), operator.uid);
    refreshAll();
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

export async function approveBotLinkAction(clientId: number, code: string): Promise<ActionResult> {
  const operator = await requireSession();
  try {
    const id = z.number().int().positive().parse(clientId);
    const approved = await approveTelegramLink(id, operator.uid, z.string().regex(/^\d{8}$/).parse(code));
    refreshAll();
    return approved ? { ok: true } : { ok: false, error: "Код неверен или ссылка уже недействительна" };
  } catch (e) {
    return fail(e);
  }
}

export async function unlinkBotAction(clientId: number, unlink: boolean): Promise<ActionResult> {
  const operator = await requireSession();
  try {
    await revokeTelegramLinks(z.number().int().positive().parse(clientId), operator.uid, z.boolean().parse(unlink));
    refreshAll();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const settingsSchema = z.object({
  remindBefore: z.boolean().optional(),
  remindOnDay: z.boolean().optional(),
  remindOverdue: z.boolean().optional(),
  notifyAdmin: z.boolean().optional(),
  sendHour: z.number().int().min(6).max(22).optional(),
  adminDebtDays: z.number().int().min(1).max(30).optional(),
  payInstructions: z.string().trim().max(500).optional(),
});

export async function updateBotSettingsAction(input: z.input<typeof settingsSchema>): Promise<ActionResult> {
  await requireSession();
  try {
    const data = settingsSchema.parse(input);
    await db.botSettings.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
    revalidatePath("/bot");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const companySchema = z.object({
  requisites: z.string().trim().min(3, "Укажите реквизиты").max(600),
  city: z.string().trim().min(2).max(60),
  hotline: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? normalizePhone(v) : ""))
    // 8 800 … тоже подходит: normalizePhone приводит его к +7 800 …
    .refine((v) => !v || /^\+7 \d{3} \d{3}-\d{2}-\d{2}$/.test(v), "Горячая линия: +7 900 000-00-00 или 8 800 …"),
});

export async function updateCompanyAction(input: z.input<typeof companySchema>): Promise<ActionResult> {
  await requireSession();
  try {
    const d = companySchema.parse(input);
    await db.$transaction([
      db.setting.upsert({ where: { key: "company.requisites" }, update: { value: d.requisites }, create: { key: "company.requisites", value: d.requisites } }),
      db.setting.upsert({ where: { key: "company.city" }, update: { value: d.city }, create: { key: "company.city", value: d.city } }),
      db.setting.upsert({ where: { key: "company.hotline" }, update: { value: d.hotline }, create: { key: "company.hotline", value: d.hotline } }),
    ]);
    revalidatePath("/app", "layout");
    revalidatePath("/bot");
    revalidatePath("/contracts/new");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Загрузка QR СБП: сохраняем картинку и считываем из неё ссылку на оплату. */
export async function uploadSbpAction(form: FormData): Promise<ActionResult<{ link: string | null }>> {
  await requireSession();
  try {
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) return { ok: false, error: "Выберите картинку с QR-кодом" };
    if (!SBP_MIME.includes(file.type)) return { ok: false, error: "Нужна картинка PNG, JPG или WEBP" };
    if (file.size > SBP_MAX_BYTES) return { ok: false, error: "Файл больше 3 МБ" };
    const buf = Buffer.from(await file.arrayBuffer());
    const link = await decodeQr(buf);
    if (link && !isValidPayLink(link)) return { ok: false, error: "В QR не ссылка на оплату. Проверьте, что это QR СБП." };
    await saveSbp(buf, file.type, link);
    revalidatePath("/bot");
    return { ok: true, data: { link } };
  } catch (e) {
    return fail(e);
  }
}

export async function setSbpLinkAction(link: string): Promise<ActionResult> {
  await requireSession();
  const v = link.trim();
  if (v && !isValidPayLink(v)) return { ok: false, error: "Ссылка должна начинаться с https://" };
  try {
    await saveSbpLink(v || null);
    revalidatePath("/bot");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function removeSbpAction(): Promise<ActionResult> {
  await requireSession();
  try {
    await removeSbp();
    revalidatePath("/bot");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const bikeSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => (/^\d+$/.test(v) ? `VB-${v.padStart(3, "0")}` : v))
    .refine((v) => /^VB-\d{3,4}$/.test(v), "Номер в формате VB-051"),
  model: z.string().trim().max(80).default("Электровелосипед"),
});

export async function addBikeAction(input: z.input<typeof bikeSchema>): Promise<ActionResult<{ code: string }>> {
  await requireSession();
  try {
    const d = bikeSchema.parse(input);
    if (await db.bike.findUnique({ where: { code: d.code } })) return { ok: false, error: `${d.code} уже есть в парке` };
    await db.bike.create({ data: { code: d.code, model: d.model || "Электровелосипед",
      ...(isDemo() ? { lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, gpsUpdatedAt: new Date() } : {}),
    } });
    refreshAll();
    return { ok: true, data: { code: d.code } };
  } catch (e) {
    return fail(e);
  }
}

export async function setBikeServiceAction(bikeId: number, service: boolean): Promise<ActionResult> {
  const actor = await requireSession();
  try {
    await billingTransaction(async (tx) => {
      const bike = await tx.bike.findUniqueOrThrow({ where: { id: bikeId } });
      if (bike.status === "RENTED" || await tx.contract.findFirst({ where: { bikeId, status: "ACTIVE" }, select: { id: true } })) {
        throw new DomainError("Сначала примите велосипед на склад");
      }
      await tx.bike.update({ where: { id: bikeId }, data: { status: service ? "SERVICE" : "STOCK" } });
      await tx.bikeEvent.create({ data: { bikeId, kind: "note", text: bike.status === "REVIEW" ? "Сверка: " + (service ? "в ремонте" : "на складе") + " · " + actor.name
        : service ? "Отправлен в ремонт" : "Вернулся из ремонта на склад" } });
    });
    refreshAll();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
