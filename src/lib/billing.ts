import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { addDays, dayDiff, startOfDay } from "./dates";
import { rub } from "./money";
import { WAREHOUSE } from "./geo";
import { periodWords } from "./billing-words";
import { sqliteWrite as billingTransaction } from "./sqlite-write";
import { nextContractNumber } from "./contract-sequence";
import { balanceOf, debtWhere, outstanding, type Balance } from "./balance";
import { isDemo } from "./demo";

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
export async function ensureCharges(now = new Date(), tx?: Tx): Promise<number> {
  if (!tx) return billingTransaction((transaction) => ensureCharges(now, transaction));
  const horizon = addDays(startOfDay(now), 1);
  const contracts = await tx.contract.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      startAt: true,
      periodDays: true,
      price: true,
      rentalImport: { select: { nextChargeAt: true } },
      charges: { where: { kind: "RENT" }, orderBy: { periodStart: "desc" }, take: 1, select: { periodStart: true } },
    },
  });
  let created = 0;
  for (const contract of contracts) created += await accrueContract(tx, contract, horizon);
  await logOverdue(now, tx);
  return created;
}

type ScheduledContract = {
  id: number;
  startAt: Date;
  price: number;
  periodDays: number;
  rentalImport: { nextChargeAt: Date } | null;
  charges: { periodStart: Date }[];
};

async function accrueContract(tx: Tx, contract: ScheduledContract, horizon: Date): Promise<number> {
  const { periodDays, price, id } = contract;
  if (!Number.isSafeInteger(periodDays) || periodDays < 1 || !validRubles(price)) {
    throw new DomainError(`Некорректный тариф договора ${id}`);
  }
  const first = contract.rentalImport?.nextChargeAt ?? startOfDay(contract.startAt);
  let next = contract.charges[0] ? addDays(contract.charges[0].periodStart, periodDays) : first;
  let created = 0;
  while (next <= horizon) {
    const end = addDays(next, periodDays);
    await tx.charge.create({
      data: { contractId: id, periodStart: next, periodEnd: end, dueAt: next, amount: price },
    });
    created++;
    next = end;
  }
  return created;
}

/** Пишет в историю велосипеда «Срок оплаты прошёл» — один раз на начисление. */
async function logOverdue(now: Date, tx: Tx) {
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
let pendingEnsure: Promise<void> | undefined;
export async function ensureChargesThrottled(): Promise<void> {
  if (pendingEnsure) return pendingEnsure;
  if (Date.now() - lastEnsure < 60_000) return;
  pendingEnsure = ensureCharges().then(() => { lastEnsure = Date.now(); })
    .finally(() => { pendingEnsure = undefined; });
  return pendingEnsure;
}

export class DomainError extends Error {}
export const MAX_RUBLES = 2_147_483_647;

function validRubles(value: number, minimum = 1): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= MAX_RUBLES;
}

type RentalInput = {
  clientId?: number;
  fullName: string;
  passport: string;
  phone: string;
  registrationAddress?: string;
  telegramUsername: string | null;
  bikeId: number;
  tariffId: number;
  by: string;
  actorId?: number;
};

export type IssueInput = RentalInput & {
  paidNow: boolean;
  method: string;
};

export function newLinkCode(): string {
  // 10 символов base36 — достаточно, чтобы ссылку нельзя было подобрать.
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("") + Date.now().toString(36).slice(-2);
}

async function rentalBikeAndTariff(input: RentalInput, tx: Tx, allowReview = false) {
  const bike = await tx.bike.findUnique({ where: { id: input.bikeId } });
  if (!bike) throw new DomainError("Велосипед не найден");
  if (await tx.contract.findFirst({ where: { bikeId: bike.id, status: "ACTIVE" }, select: { id: true } })) {
    throw new DomainError(`У ${bike.code} уже есть действующая аренда`);
  }
  if (bike.status !== "STOCK" && !(allowReview && bike.status === "REVIEW")) throw new DomainError(`${bike.code} сейчас не на складе`);
  const tariff = await tx.tariff.findUnique({ where: { id: input.tariffId } });
  if (!tariff?.active || !validRubles(tariff.price) || !Number.isSafeInteger(tariff.periodDays) || tariff.periodDays < 1) {
    throw new DomainError("Тариф недоступен");
  }
  return { bike, tariff };
}

async function saveRentalClient(input: RentalInput, tx: Tx) {
  const selected = input.clientId ? await tx.client.findUnique({ where: { id: input.clientId } }) : null;
  const client = selected ?? await tx.client.findFirst({ where: { passport: input.passport }, orderBy: { id: "asc" } });
  const person = {
    fullName: input.fullName,
    passport: input.passport,
    phone: input.phone,
    ...(input.registrationAddress !== undefined ? { registrationAddress: input.registrationAddress } : {}),
    ...(input.telegramUsername ? { telegramUsername: input.telegramUsername } : {}),
  };
  if (client) return tx.client.update({ where: { id: client.id }, data: person });
  return tx.client.create({ data: { ...person, botLinkCode: newLinkCode() } });
}

/** Выдача велосипеда: клиент → договор → первое начисление → (оплата) → велосипед в аренде. */
export async function issueBike(input: IssueInput, now = new Date()) {
  return billingTransaction(async (tx) => {
    const { bike, tariff } = await rentalBikeAndTariff(input, tx);
    const client = await saveRentalClient(input, tx);
    const number = await nextContractNumber(tx);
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
      await tx.paymentOperation.create({
        data: {
          contractId: contract.id, targetChargeId: charge.id, amount: tariff.price, method: input.method,
          source: "ISSUE", actorId: input.actorId, actorName: input.by, createdAt: now,
          allocations: { create: { contractId: contract.id, chargeId: charge.id, amount: tariff.price, method: input.method, paidAt: now, createdBy: input.by } },
        },
      });
    }

    await tx.bike.update({ where: { id: bike.id }, data: { status: "RENTED", mileageToday: 0 } });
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

export type RentalImportInput = RentalInput & {
  actorId: number;
  sourceNumber: string;
  startAt: Date;
  paidFrom: Date | null;
  paidThrough: Date | null;
  price: number;
  periodDays: number;
  openingDebt: number;
  openingDueAt: Date | null;
  nextChargeAt: Date;
};

export async function importRental(input: RentalImportInput, now = new Date()) {
  const today = startOfDay(now);
  const startAt = startOfDay(input.startAt);
  const paidFrom = input.paidFrom && startOfDay(input.paidFrom);
  const paidThrough = input.paidThrough && startOfDay(input.paidThrough);
  const nextChargeAt = startOfDay(input.nextChargeAt);
  const openingDueAt = input.openingDueAt && startOfDay(input.openingDueAt);
  if (!(startAt <= today)) throw new DomainError("Дата начала аренды должна быть не позже сегодняшнего дня");
  if (!(nextChargeAt >= today)) throw new DomainError("Укажите следующее начисление начиная с сегодняшнего дня");
  if ((paidFrom || paidThrough) && !(paidFrom && paidThrough && paidFrom >= startAt && paidFrom <= paidThrough && paidThrough < nextChargeAt)) {
    throw new DomainError("Укажите обе границы оплаченного периода между началом аренды и следующим начислением");
  }
  if (!validRubles(input.price) || !Number.isSafeInteger(input.periodDays) || input.periodDays < 1 || input.periodDays > 3660) {
    throw new DomainError("Проверьте сумму тарифа и длительность расчётного периода");
  }
  if (!validRubles(input.openingDebt, 0)) throw new DomainError("Укажите долг целым числом рублей");
  if (openingDueAt && (!input.openingDebt || !(openingDueAt >= startAt && openingDueAt < today))) {
    throw new DomainError("Дата просрочки должна быть раньше сегодняшнего дня и не раньше начала аренды");
  }

  const sourceNumber = input.sourceNumber.trim() || null;
  const sourceNumberKey = sourceNumber?.normalize("NFKC").replace(/\s+/g, " ").toLowerCase() ?? null;
  const rentalKey = `${input.bikeId}:${startAt.toISOString()}`;
  return billingTransaction(async (tx) => {
    const duplicate = await tx.rentalImport.findFirst({
      where: { OR: [{ rentalKey }, ...(sourceNumberKey ? [{ sourceNumberKey }] : [])] },
      select: { contractId: true },
    });
    if (duplicate) throw new DomainError("Эта аренда уже перенесена");
    const { bike, tariff } = await rentalBikeAndTariff(input, tx, true);
    const client = await saveRentalClient(input, tx);
    const last = await tx.contract.findFirst({ where: { number: { lt: 0 } }, orderBy: { number: "asc" }, select: { number: true } });
    // Внутренний номер переноса не расходует нумерацию новых выдач.
    const contract = await tx.contract.create({
      data: {
        number: (last?.number ?? 0) - 1, bikeId: bike.id, clientId: client.id, tariffId: tariff.id,
        startAt, price: input.price, periodDays: input.periodDays, createdAt: now,
        rentalImport: { create: {
          sourceNumber, sourceNumberKey, rentalKey, paidFrom, paidThrough, openingDebt: input.openingDebt,
          openingDueAt, nextChargeAt, actorId: input.actorId, actorName: input.by, createdAt: now,
        } },
      },
    });
    if (input.openingDebt > 0) {
      // Если возраст неизвестен, минимальная техническая просрочка включает остаток в текущий долг.
      const dueAt = openingDueAt ?? addDays(today, -1);
      await tx.charge.create({ data: {
        contractId: contract.id, kind: "OPENING_BALANCE", periodStart: dueAt, periodEnd: today,
        dueAt, amount: input.openingDebt, overdueLoggedAt: now, createdAt: now,
      } });
    }
    await tx.bike.update({ where: { id: bike.id }, data: { status: "RENTED" } });
    await tx.bikeEvent.create({ data: {
      bikeId: bike.id, kind: "rental_import", text: "Действующая аренда перенесена в CRM", createdAt: now,
    } });
    return { contractId: contract.id, clientId: client.id, bikeCode: bike.code };
  });
}

/**
 * Приём оплаты по начислению. Сумма сверх остатка по начислению гасит следующие долги договора
 * (от старых к новым), а остаток после этого не принимается — переплаты в системе не храним.
 */
type PaymentContext = { requestId: string; actorId: number } | { demo: true };

export async function recordPayment(chargeId: number, amount: number, method: string, by: string, now = new Date(), context?: PaymentContext) {
  if (!validRubles(amount)) throw new DomainError("Укажите положительную сумму в целых рублях");
  const manual = context && "requestId" in context ? context : undefined;
  return billingTransaction(async (tx) => {
    if (manual) {
      const existing = await tx.paymentOperation.findUnique({
        where: { requestId: manual.requestId }, include: { contract: { select: { bikeId: true } } },
      });
      if (existing) {
        if (existing.targetChargeId !== chargeId || existing.amount !== amount ||
          existing.method !== method || existing.actorId !== manual.actorId) {
          throw new DomainError("Этот запрос оплаты уже использован для другой операции");
        }
        return { operationId: existing.id, bikeId: existing.contract.bikeId, replayed: true };
      }
    }
    const charge = await tx.charge.findUnique({
      where: { id: chargeId },
      include: { contract: { select: { bikeId: true } } },
    });
    if (!charge) throw new DomainError("Начисление не найдено");
    if (charge.kind === "PENALTY" && !outstanding(charge)) throw new DomainError("По этому штрафу нет остатка к оплате");
    const open = await tx.charge.findMany({
      where: { contractId: charge.contractId, paidAt: null },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    });
    // Сначала выбранное начисление, затем остальные по сроку.
    const queue = [open.find((c) => c.id === chargeId), ...open.filter((c) => c.id !== chargeId)].filter(
      (c): c is NonNullable<typeof c> => !!c && c.paid < c.amount,
    );
    const totalOpen = balanceOf(queue).total;
    if (totalOpen === 0) throw new DomainError("Это начисление уже оплачено");
    if (amount > totalOpen) throw new DomainError(`Сумма больше, чем начислено к оплате по договору (${rub(totalOpen)})`);

    const operation = await tx.paymentOperation.create({
      data: {
        requestId: manual?.requestId, actorId: manual?.actorId, actorName: by, createdAt: now,
        contractId: charge.contractId, targetChargeId: chargeId, amount, method,
        source: context && "demo" in context ? "DEMO" : "MANUAL",
      },
    });
    let left = amount;
    let partial = false;
    for (const c of queue) {
      if (left <= 0) break;
      const part = Math.min(left, c.amount - c.paid);
      const paid = c.paid + part;
      partial ||= paid < c.amount;
      await tx.charge.update({
        where: { id: c.id },
        data: { paid, paidAt: paid >= c.amount ? now : null, claimedAt: paid >= c.amount ? null : c.claimedAt },
      });
      await tx.payment.create({
        data: { contractId: c.contractId, chargeId: c.id, operationId: operation.id, amount: part, method, paidAt: now, createdBy: by },
      });
      left -= part;
    }
    await tx.bikeEvent.create({
      data: {
        bikeId: charge.contract.bikeId,
        kind: "payment",
        text: `Оплата ${rub(amount)}${partial ? " (частично)" : ""}`,
        createdAt: now,
      },
    });
    return { operationId: operation.id, bikeId: charge.contract.bikeId, replayed: false };
  });
}

/** Приём велосипеда на склад: договор закрывается, будущие неоплаченные периоды отменяются, долг остаётся. */
export async function returnBike(bikeId: number, now = new Date(), actor?: { id: number; name: string; contractId: number }) {
  return billingTransaction(async (tx) => {
    const bike = await tx.bike.findUnique({ where: { id: bikeId } });
    if (!bike) throw new DomainError("Велосипед не найден");
    const contract = await tx.contract.findFirst({
      where: { bikeId, status: "ACTIVE" },
      include: { rentalImport: true, charges: { where: { kind: "RENT" }, orderBy: { periodStart: "desc" }, take: 1 } },
    });
    if (!contract) throw new DomainError(`${bike.code} не числится в аренде`);
    if (actor && actor.contractId !== contract.id) throw new DomainError("Аренда уже изменилась. Обновите карточку велосипеда");

    // Дозаписываем наступившие периоды, даже если воркер отставал во время простоя.
    await accrueContract(tx, contract, startOfDay(now));
    const cancelled = await tx.charge.findMany({
      where: { contractId: contract.id, kind: "RENT", periodStart: { gt: now }, paid: 0 },
      select: { id: true, periodStart: true, periodEnd: true, dueAt: true, amount: true },
    });
    await tx.charge.deleteMany({ where: { id: { in: cancelled.map((charge) => charge.id) } } });
    await tx.bike.update({
      where: { id: bikeId },
      data: { status: "STOCK", ...(isDemo() ? { lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, gpsUpdatedAt: now } : {}) },
    });
    const debt = await tx.charge.findMany({ where: { contractId: contract.id, paidAt: null } });
    const sum = balanceOf(debt).total;
    await tx.contract.update({ where: { id: contract.id }, data: {
      status: "CLOSED", closedAt: now, closureAudit: {
        actorId: actor?.id ?? null, actorName: actor?.name ?? null, openBalance: sum,
        cancelled: cancelled.map((charge) => ({
          ...charge, periodStart: charge.periodStart.toISOString(), periodEnd: charge.periodEnd.toISOString(), dueAt: charge.dueAt.toISOString(),
        })),
      },
    } });
    await tx.bikeEvent.create({
      data: {
        bikeId,
        kind: "returned",
        text: sum > 0 ? `Принят на склад · долг ${rub(sum)} остаётся за клиентом`
          : contract.rentalImport ? "Принят на склад, перенесённая аренда закрыта" : `Принят на склад, договор № ${contract.number} закрыт`,
        createdAt: now,
      },
    });
  });
}

/** Открытые (неоплаченные) начисления с наступившим сроком — для экранов долгов. */
export async function openDueCharges(now = new Date()) {
  return db.charge.findMany({
    where: { paidAt: null, ...debtWhere(now) },
    include: { contract: { include: { client: true, bike: true, tariff: true, rentalImport: { select: { openingDueAt: true } } } } },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
  });
}

export type DebtRow = {
  contractId: number;
  clientId: number;
  clientName: string;
  bikeCode: string;
  sum: number;
  balance: Balance;
  days: number;
  oldestDue: Date;
  oldestChargeId: number;
  linked: boolean;
  hasUndatedOpeningDebt: boolean;
};

/** Должники: по одному ряду на договор, сумма всех просроченных начислений. */
export async function debtors(now = new Date()): Promise<DebtRow[]> {
  const charges = await openDueCharges(now);
  const grouped = new Map<number, typeof charges>();
  for (const c of charges) {
    if (!outstanding(c)) continue;
    const group = grouped.get(c.contractId) ?? [];
    group.push(c);
    grouped.set(c.contractId, group);
  }
  return [...grouped.values()].map((group) => {
    const c = group[0];
    const balance = balanceOf(group);
    return {
      contractId: c.contractId,
      clientId: c.contract.clientId,
      clientName: c.contract.client.fullName,
      bikeCode: c.contract.bike.code,
      sum: balance.total,
      balance,
      days: overdueDays(c.dueAt, now),
      oldestDue: c.dueAt,
      oldestChargeId: c.id,
      linked: !!c.contract.client.telegramVerifiedAt && !c.contract.client.telegramBlockedAt,
      hasUndatedOpeningDebt: group.some((charge) => charge.kind === "OPENING_BALANCE" && !c.contract.rentalImport?.openingDueAt),
    };
  }).sort((a, b) => b.days - a.days || b.sum - a.sum);
}
