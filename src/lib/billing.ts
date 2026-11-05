import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { addDays, dayDiff, startOfDay } from "./dates";
import { rub } from "./money";
import { WAREHOUSE } from "./geo";
import { periodWords } from "./billing-words";

type Tx = Prisma.TransactionClient;

export type ChargeState = "paid" | "overdue" | "today" | "soon" | "upcoming";

/** Статус начисления относительно «сегодня» по Москве. Срок в день оплаты ещё не просрочка. */
export function chargeState(c: { amount: number; paid: number; dueAt: Date }, now = new Date()): ChargeState {
  if (c.paid >= c.amount) return "paid";
  const d = dayDiff(now, c.dueAt);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 2) return "soon";
  return "upcoming";
}

export function overdueDays(dueAt: Date, now = new Date()): number {
  return Math.max(0, dayDiff(dueAt, now));
}

export { periodWords };

/**
 * Начисления создаются по предоплате: срок оплаты периода — его первый день.
 * Следующее начисление появляется заранее, за день до срока, чтобы бот успел напомнить.
 * Идемпотентно: повторный вызов ничего не дублирует.
 */
export async function ensureCharges(now = new Date(), tx: Tx | typeof db = db): Promise<number> {
  const horizon = addDays(startOfDay(now), 1);
  const contracts = await tx.contract.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      startAt: true,
      periodDays: true,
      price: true,
      charges: { orderBy: { periodStart: "desc" }, take: 1, select: { periodStart: true } },
    },
  });
  let created = 0;
  for (const c of contracts) {
    const first = startOfDay(c.startAt);
    let next = c.charges[0] ? addDays(c.charges[0].periodStart, c.periodDays) : first;
    while (next.getTime() <= horizon.getTime()) {
      await tx.charge.create({
        data: {
          contractId: c.id,
          periodStart: next,
          periodEnd: addDays(next, c.periodDays),
          dueAt: next,
          amount: c.price,
        },
      });
      created++;
      next = addDays(next, c.periodDays);
    }
  }
  await logOverdue(now, tx);
  return created;
}

/** Пишет в историю велосипеда «Срок оплаты прошёл» — один раз на начисление. */
async function logOverdue(now: Date, tx: Tx | typeof db) {
  const late = await tx.charge.findMany({
    where: { paidAt: null, overdueLoggedAt: null, dueAt: { lt: startOfDay(now) } },
    select: { id: true, dueAt: true, contract: { select: { bikeId: true } } },
  });
  for (const c of late) {
    // Событие датируется следующим днём после срока — моментом, когда оплата стала просроченной.
    await tx.bikeEvent.create({
      data: { bikeId: c.contract.bikeId, kind: "overdue", text: "Срок оплаты прошёл", createdAt: addDays(c.dueAt, 1) },
    });
    await tx.charge.update({ where: { id: c.id }, data: { overdueLoggedAt: now } });
  }
}

// Генерация начислений из веб-запросов: не чаще раза в минуту на процесс.
let lastEnsure = 0;
export async function ensureChargesThrottled(): Promise<void> {
  if (Date.now() - lastEnsure < 60_000) return;
  lastEnsure = Date.now();
  await ensureCharges();
}

export class DomainError extends Error {}

export type IssueInput = {
  clientId?: number;
  fullName: string;
  passport: string;
  phone: string;
  telegramUsername: string | null;
  bikeId: number;
  tariffId: number;
  paidNow: boolean;
  method: string;
  by: string;
};

export function newLinkCode(): string {
  // 10 символов base36 — достаточно, чтобы ссылку нельзя было подобрать.
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("") + Date.now().toString(36).slice(-2);
}

/** Выдача велосипеда: клиент → договор → первое начисление → (оплата) → велосипед в аренде. */
export async function issueBike(input: IssueInput, now = new Date()) {
  return db.$transaction(async (tx) => {
    const bike = await tx.bike.findUnique({ where: { id: input.bikeId } });
    if (!bike) throw new DomainError("Велосипед не найден");
    if (bike.status !== "STOCK") throw new DomainError(`${bike.code} сейчас не на складе`);

    const tariff = await tx.tariff.findUnique({ where: { id: input.tariffId } });
    if (!tariff || !tariff.active) throw new DomainError("Тариф не найден");

    let client = input.clientId ? await tx.client.findUnique({ where: { id: input.clientId } }) : null;
    if (!client) {
      client = await tx.client.findFirst({ where: { passport: input.passport } });
    }
    const person = {
      fullName: input.fullName,
      passport: input.passport,
      phone: input.phone,
      // Пустое поле в форме не стирает уже известный username.
      ...(input.telegramUsername ? { telegramUsername: input.telegramUsername } : {}),
    };
    if (client) {
      client = await tx.client.update({ where: { id: client.id }, data: person });
    } else {
      client = await tx.client.create({ data: { ...person, botLinkCode: newLinkCode() } });
    }

    const last = await tx.contract.findFirst({ orderBy: { number: "desc" }, select: { number: true } });
    const number = (last?.number ?? 0) + 1;
    const startAt = now;
    const periodStart = startOfDay(now);

    const contract = await tx.contract.create({
      data: {
        number,
        clientId: client.id,
        bikeId: bike.id,
        tariffId: tariff.id,
        price: tariff.price,
        periodDays: tariff.periodDays,
        startAt,
      },
    });

    const charge = await tx.charge.create({
      data: {
        contractId: contract.id,
        periodStart,
        periodEnd: addDays(periodStart, tariff.periodDays),
        dueAt: periodStart,
        amount: tariff.price,
        paid: input.paidNow ? tariff.price : 0,
        paidAt: input.paidNow ? now : null,
      },
    });
    if (input.paidNow) {
      await tx.payment.create({
        data: { contractId: contract.id, chargeId: charge.id, amount: tariff.price, method: input.method, paidAt: now, createdBy: input.by },
      });
    }

    await tx.bike.update({ where: { id: bike.id }, data: { status: "RENTED", mileageToday: 0 } });
    // Заявка из приложения выполнена — велосипед выдан.
    await tx.rentalRequest.updateMany({ where: { clientId: client.id, status: "NEW" }, data: { status: "DONE" } });
    await tx.bikeEvent.create({
      data: { bikeId: bike.id, kind: "issued", text: `Выдан по договору № ${number}`, createdAt: now },
    });
    if (input.paidNow) {
      await tx.bikeEvent.create({
        data: { bikeId: bike.id, kind: "payment", text: `Оплата ${rub(tariff.price)} ${periodWords(tariff.code).for}`, createdAt: now },
      });
    }
    return { contractId: contract.id, number, clientId: client.id, bikeCode: bike.code };
  });
}

/**
 * Приём оплаты по начислению. Сумма сверх остатка по начислению гасит следующие долги договора
 * (от старых к новым), а остаток после этого не принимается — переплаты в системе не храним.
 */
export async function recordPayment(chargeId: number, amount: number, method: string, by: string, now = new Date()) {
  if (!Number.isInteger(amount) || amount <= 0) throw new DomainError("Сумма должна быть больше нуля");
  return db.$transaction(async (tx) => {
    const charge = await tx.charge.findUnique({
      where: { id: chargeId },
      include: { contract: { include: { tariff: true } } },
    });
    if (!charge) throw new DomainError("Начисление не найдено");
    const open = await tx.charge.findMany({
      where: { contractId: charge.contractId, paidAt: null },
      orderBy: { dueAt: "asc" },
    });
    // Сначала выбранное начисление, затем остальные по сроку.
    const queue = [open.find((c) => c.id === chargeId), ...open.filter((c) => c.id !== chargeId)].filter(
      (c): c is NonNullable<typeof c> => !!c && c.paid < c.amount,
    );
    const totalOpen = queue.reduce((s, c) => s + c.amount - c.paid, 0);
    if (totalOpen === 0) throw new DomainError("Это начисление уже оплачено");
    if (amount > totalOpen) throw new DomainError(`Сумма больше, чем начислено к оплате по договору (${rub(totalOpen)})`);

    let left = amount;
    for (const c of queue) {
      if (left <= 0) break;
      const part = Math.min(left, c.amount - c.paid);
      const paid = c.paid + part;
      await tx.charge.update({
        where: { id: c.id },
        data: { paid, paidAt: paid >= c.amount ? now : null, claimedAt: paid >= c.amount ? null : c.claimedAt },
      });
      await tx.payment.create({
        data: { contractId: c.contractId, chargeId: c.id, amount: part, method, paidAt: now, createdBy: by },
      });
      left -= part;
    }
    const words = periodWords(charge.contract.tariff.code);
    await tx.bikeEvent.create({
      data: {
        bikeId: charge.contract.bikeId,
        kind: "payment",
        text: amount >= charge.contract.price ? `Оплата ${rub(amount)} ${words.for}` : `Оплата ${rub(amount)} (частично)`,
        createdAt: now,
      },
    });
  });
}

/** Приём велосипеда на склад: договор закрывается, будущие неоплаченные периоды отменяются, долг остаётся. */
export async function returnBike(bikeId: number, now = new Date()) {
  return db.$transaction(async (tx) => {
    const bike = await tx.bike.findUnique({ where: { id: bikeId } });
    if (!bike) throw new DomainError("Велосипед не найден");
    const contract = await tx.contract.findFirst({ where: { bikeId, status: "ACTIVE" } });
    if (!contract) throw new DomainError(`${bike.code} не числится в аренде`);

    await tx.charge.deleteMany({
      where: { contractId: contract.id, periodStart: { gt: now }, paid: 0 },
    });
    await tx.contract.update({ where: { id: contract.id }, data: { status: "CLOSED", closedAt: now } });
    await tx.bike.update({
      where: { id: bikeId },
      data: { status: "STOCK", lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, gpsUpdatedAt: now },
    });
    const debt = await tx.charge.findMany({ where: { contractId: contract.id, paidAt: null } });
    const sum = debt.reduce((s, c) => s + c.amount - c.paid, 0);
    await tx.bikeEvent.create({
      data: {
        bikeId,
        kind: "returned",
        text: sum > 0 ? `Принят на склад · долг ${rub(sum)} остаётся за клиентом` : `Принят на склад, договор № ${contract.number} закрыт`,
        createdAt: now,
      },
    });
  });
}

/** Открытые (неоплаченные) начисления с наступившим сроком — для экранов долгов. */
export async function openDueCharges(now = new Date()) {
  return db.charge.findMany({
    where: { paidAt: null, dueAt: { lte: startOfDay(now) } },
    include: { contract: { include: { client: true, bike: true, tariff: true } } },
    orderBy: { dueAt: "asc" },
  });
}

export type DebtRow = {
  contractId: number;
  clientId: number;
  clientName: string;
  bikeCode: string;
  sum: number;
  days: number;
  oldestDue: Date;
  oldestChargeId: number;
  linked: boolean;
};

/** Должники: по одному ряду на договор, сумма всех просроченных начислений. */
export async function debtors(now = new Date()): Promise<DebtRow[]> {
  const charges = await openDueCharges(now);
  const byContract = new Map<number, DebtRow>();
  for (const c of charges) {
    if (chargeState(c, now) !== "overdue") continue;
    const row = byContract.get(c.contractId);
    const left = c.amount - c.paid;
    if (row) {
      row.sum += left;
      continue;
    }
    byContract.set(c.contractId, {
      contractId: c.contractId,
      clientId: c.contract.clientId,
      clientName: c.contract.client.fullName,
      bikeCode: c.contract.bike.code,
      sum: left,
      days: overdueDays(c.dueAt, now),
      oldestDue: c.dueAt,
      oldestChargeId: c.id,
      linked: !!c.contract.client.telegramChatId,
    });
  }
  return [...byContract.values()].sort((a, b) => b.days - a.days || b.sum - a.sum);
}
