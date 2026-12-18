import { db } from "./db";
import { DomainError } from "./billing";
import { distanceKm } from "./geo";
import { sendGuardCommand } from "./gps";
import { sendToAdmin, sendToClient } from "./bot/send";
import { isDemo } from "./demo";

// Функции курьера в приложении: охрана байка, поломка, запись на возврат, запас хода.

async function activeRental(clientId: number) {
  const c = await db.contract.findFirst({
    where: { clientId, status: "ACTIVE" },
    include: { bike: { include: { bikeModel: true } }, client: true },
    orderBy: { startAt: "desc" },
  });
  if (!c) throw new DomainError("У вас нет активной аренды");
  return c;
}

/** Запас хода по заряду установленного аккумулятора. Второй АКБ из комплекта трекер не видит. */
export function rangeKm(battery: number, modelRangeKm = 70) {
  return Math.max(0, Math.round((battery / 100) * modelRangeKm));
}

// ── Охрана ────────────────────────────────────────────

export const GUARD_RADIUS_KM = 0.05;

export async function setGuard(clientId: number, on: boolean, now = new Date()) {
  if (!isDemo()) throw new DomainError("Охрана недоступна");
  const c = await activeRental(clientId);
  const bike = c.bike;
  if (on) {
    if (bike.locked) throw new DomainError("Байк заблокирован за долг — сначала оплатите");
    if (bike.lat === null || bike.lng === null) throw new DomainError("Позиция велосипеда неизвестна");
    if (!(await sendGuardCommand(bike.code, true))) throw new DomainError("Трекер не ответил. Попробуйте ещё раз");
    await db.bike.update({ where: { id: bike.id }, data: { guard: true, guardLat: bike.lat, guardLng: bike.lng, guardAlarmAt: null } });
    await db.bikeEvent.create({ data: { bikeId: bike.id, kind: "note", text: "Курьер поставил байк на охрану", createdAt: now } });
  } else {
    if (!(await sendGuardCommand(bike.code, false))) throw new DomainError("Трекер не ответил. Попробуйте ещё раз");
    await db.bike.update({ where: { id: bike.id }, data: { guard: false, guardLat: null, guardLng: null, guardAlarmAt: null } });
    await db.bikeEvent.create({ data: { bikeId: bike.id, kind: "note", text: "Охрана снята", createdAt: now } });
  }
}

/** Проверка охраны по свежим координатам: байк сдвинулся — тревога курьеру и в Велибери (не чаще раза в 10 минут). */
export async function checkGuards(now = new Date()) {
  if (!isDemo()) return 0;
  const bikes = await db.bike.findMany({
    where: { guard: true },
    include: { contracts: { where: { status: "ACTIVE" }, select: { clientId: true } } },
  });
  let alarms = 0;
  for (const b of bikes) {
    if (b.lat == null || b.lng == null || b.guardLat == null || b.guardLng == null) continue;
    if (distanceKm(b.lat, b.lng, b.guardLat, b.guardLng) < GUARD_RADIUS_KM) continue;
    if (b.guardAlarmAt && now.getTime() - b.guardAlarmAt.getTime() < 10 * 60_000) continue;
    await db.bike.update({ where: { id: b.id }, data: { guardAlarmAt: now } });
    await db.bikeEvent.create({ data: { bikeId: b.id, kind: "overdue", text: "Тревога: байк сдвинулся, стоя на охране", createdAt: now } });
    const clientId = b.contracts[0]?.clientId;
    if (clientId) {
      await sendToClient({ clientId, kind: "guard", text: `🚨 <b>${b.code}</b> сдвинулся, стоя на охране! Если это не вы — позвоните в Велибери.`, now });
    }
    await sendToAdmin(`🚨 Тревога: ${b.code} сдвинулся, стоя на охране. Проверьте в CRM.`, now);
    alarms++;
  }
  return alarms;
}

// ── Поломка ───────────────────────────────────────────

export const BREAKDOWN_KINDS: Record<string, string> = {
  wont_start: "Не заводится",
  battery: "Аккумулятор / зарядка",
  brakes: "Тормоза",
  wheel: "Колесо / прокол",
  light: "Фара / свет",
  accident: "ДТП / падение",
  other: "Другое",
};

export async function reportBreakdown(clientId: number, kind: string, comment: string, now = new Date()) {
  if (!isDemo()) throw new DomainError("Кабинет курьера недоступен");
  if (!BREAKDOWN_KINDS[kind]) throw new DomainError("Выберите, что случилось");
  const c = await activeRental(clientId);
  const open = await db.serviceTicket.findFirst({ where: { clientId, status: { in: ["NEW", "IN_PROGRESS"] } } });
  if (open) throw new DomainError("Заявка уже принята — механик свяжется с вами");
  const t = await db.serviceTicket.create({
    data: { clientId, bikeId: c.bikeId, kind, comment: comment.slice(0, 500), lat: c.bike.lat, lng: c.bike.lng, createdAt: now },
  });
  await db.bikeEvent.create({ data: { bikeId: c.bikeId, kind: "overdue", text: `Поломка: ${BREAKDOWN_KINDS[kind]}${comment ? ` — ${comment.slice(0, 80)}` : ""}`, createdAt: now } });
  await sendToAdmin(`🔧 ${c.client.fullName} (${c.bike.code}): ${BREAKDOWN_KINDS[kind]}${comment ? `\n«${comment.slice(0, 200)}»` : ""}\nТелефон: ${c.client.phone}`, now);
  return t;
}

