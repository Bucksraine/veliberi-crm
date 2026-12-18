import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { DomainError } from "./billing";
import { sqliteWrite } from "./sqlite-write";

export const starlineBikeCode = /^[A-Z0-9-]{1,16}$/;
export type StarlineChoice =
  | { id: number; version: number; mode: "inventory" }
  | { id: number; version: number; mode: "create"; code: string }
  | { id: number; version: number; mode: "existing"; bikeId: number }
  | { id: number; version: number; mode: "detach" };

type Actor = { uid: number; name: string };
type BikeRef = { id: number; code: string } | null;

const bikeSelect = { id: true, code: true } as const;

async function applyChoice(tx: Prisma.TransactionClient, choice: StarlineChoice, actor: Actor, reason: string | null, now: Date) {
  const device = await tx.starlineDevice.findUnique({ where: { id: choice.id }, include: { bike: { select: bikeSelect } } });
  if (!device) throw new DomainError("Устройство отсутствует в предпросмотре");

  // Retries of the same completed action do not duplicate bikes or journal rows.
  if ((choice.mode === "inventory" && device.importedAt) ||
      (choice.mode === "create" && device.bike?.code === choice.code) ||
      (choice.mode === "existing" && device.bikeId === choice.bikeId) ||
      (choice.mode === "detach" && device.bikeId === null)) return false;
  if (device.version !== choice.version) throw new DomainError("Привязка уже изменилась. Обновите список StarLine");
  if (device.missingSince && (!device.importedAt || choice.mode === "create")) {
    throw new DomainError("Устройство отсутствует в последнем списке StarLine");
  }
  if ((device.bikeId || choice.mode === "detach") && !reason) {
    throw new DomainError("Укажите основание изменения привязки");
  }

  let bike: BikeRef = device.bike;
  if (choice.mode === "create") {
    if (device.bikeId) throw new DomainError("Для создания велосипеда сначала снимите текущую привязку");
    if (!starlineBikeCode.test(choice.code)) throw new DomainError("Проверьте внутренний номер велосипеда");
    if (await tx.bike.findUnique({ where: { code: choice.code }, select: { id: true } })) {
      throw new DomainError("Этот номер уже занят. Выберите существующий велосипед");
    }
    bike = await tx.bike.create({ data: { code: choice.code, status: "REVIEW" }, select: bikeSelect });
  } else if (choice.mode === "existing") {
    bike = await tx.bike.findUnique({ where: { id: choice.bikeId }, select: bikeSelect });
    if (!bike) throw new DomainError("Велосипед не найден");
    if (await tx.starlineDevice.findUnique({ where: { bikeId: bike.id }, select: { id: true } })) {
      throw new DomainError("У велосипеда уже есть трекер StarLine");
    }
  } else if (choice.mode === "detach") bike = null;

  const bikeId = bike?.id ?? null;
  const changedBike = device.bikeId !== bikeId;
  const previouslyAssigned = changedBike && bikeId !== null && await tx.starlineBindingEvent.findFirst({
    where: { deviceId: device.id, kind: { in: ["LINKED", "REASSIGNED", "CREATED_BIKE"] } },
    select: { id: true },
  });
  await tx.starlineDevice.update({ where: { id: device.id }, data: {
    importedAt: device.importedAt ?? now,
    bikeId,
    ...(changedBike ? { boundAt: bikeId ? now : null, positionFrom: previouslyAssigned || (bikeId && device.bikeId) ? now : null } : {}),
    version: { increment: 1 },
  } });
  await tx.starlineBindingEvent.create({ data: {
    deviceId: device.id,
    kind: choice.mode === "inventory" ? "IMPORTED" : choice.mode === "detach" ? "DETACHED"
      : choice.mode === "create" ? "CREATED_BIKE" : device.bikeId ? "REASSIGNED" : "LINKED",
    fromBikeId: device.bike?.id, fromBikeCode: device.bike?.code,
    toBikeId: bike?.id, toBikeCode: bike?.code,
    actorId: actor.uid, actorName: actor.name, reason, createdAt: now,
  } });
  return true;
}

export async function applyStarlineChoices(choices: StarlineChoice[], actor: Actor, rawReason?: string, now = new Date()) {
  const reason = rawReason?.trim() || null;
  if (!choices.length || choices.length > 200 || new Set(choices.map((choice) => choice.id)).size !== choices.length) {
    throw new DomainError("Выберите от одного до 200 разных устройств");
  }
  return sqliteWrite(async (tx) => {
    let count = 0;
    for (const choice of choices) if (await applyChoice(tx, choice, actor, reason, now)) count++;
    return count;
  });
}
