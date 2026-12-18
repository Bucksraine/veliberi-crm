"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { isDemo } from "@/lib/demo";
import { applyStarlineChoices, starlineBikeCode } from "@/lib/starline-fleet";
import { configuredStarline, starlineHealth, syncStarline } from "@/lib/starline-sync";
import { DomainError } from "@/lib/billing";

const positive = z.number().int().positive();
const item = { id: positive, version: z.number().int().nonnegative() };
const choice = z.discriminatedUnion("mode", [
  z.object({ ...item, mode: z.literal("inventory") }),
  z.object({ ...item, mode: z.literal("create"), code: z.string().trim().toUpperCase().regex(starlineBikeCode) }),
  z.object({ ...item, mode: z.literal("existing"), bikeId: positive }),
  z.object({ ...item, mode: z.literal("detach") }),
]);
const changes = z.object({ choices: z.array(choice).min(1).max(200), reason: z.string().trim().max(250).optional() });

export async function starlinePreviewAction(refresh = false) {
  await requireSession();
  if (isDemo()) return { ok: false as const, error: "Импорт StarLine недоступен в демо" };
  try {
    const source = configuredStarline();
    const update = refresh === true ? await syncStarline(source) : null;
    const [devices, bikes, sync] = await Promise.all([
      db.starlineDevice.findMany({ orderBy: [{ alias: "asc" }, { id: "asc" }],
        select: { id: true, externalId: true, alias: true, typeCode: true, version: true, importedAt: true, missingSince: true, connection: true,
          bike: { select: { id: true, code: true } } } }),
      db.bike.findMany({ where: { starlineDevice: null }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
      starlineHealth(),
    ]);
    if (update === "ok" || update === "error") revalidatePath("/", "layout");
    const preview = devices.map(({ externalId, ...row }) => ({ ...row, identifierEnd: externalId.slice(-6) }));
    return { ok: true as const, data: { devices: preview, bikes, sync, enabled: !!source, update } };
  } catch {
    return { ok: false as const, error: "Не удалось открыть список StarLine" };
  }
}

export async function saveStarlineAction(input: z.input<typeof changes>) {
  const operator = await requireSession();
  if (isDemo()) return { ok: false as const, error: "Импорт StarLine недоступен в демо" };
  try {
    const { choices, reason } = changes.parse(input);
    const count = await applyStarlineChoices(choices, operator, reason);
    revalidatePath("/", "layout");
    return { ok: true as const, count };
  } catch (error) {
    return { ok: false as const, error: error instanceof DomainError ? error.message
      : error instanceof z.ZodError ? "Проверьте выбор устройств, номера и основание" : "Не удалось подтвердить импорт StarLine" };
  }
}
