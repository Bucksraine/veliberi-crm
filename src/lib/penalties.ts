import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { DomainError } from "./billing";
import { startOfDay } from "./dates";
import { MANUAL_PENALTIES, DELAYED_RETURN, type ManualPenaltyCode, penaltyLabel } from "./penalty-catalog";
import { sqliteWrite } from "./sqlite-write";
import { rub } from "./money";

type Tx = Prisma.TransactionClient;
type Actor = { uid: number; name: string };
const MAX_BASIS = 500;

function reason(raw: string) {
  const value = raw.trim().replace(/\s+/g, " ");
  if (!value || value.length > MAX_BASIS) throw new DomainError("Укажите основание длиной до 500 символов");
  return value;
}

type IssuePenalty = Omit<Prisma.PenaltyUncheckedCreateInput, "id" | "chargeId" | "corrections">;

async function postPenalty(tx: Tx, contract: { id: number; bikeId: number }, event: IssuePenalty, now: Date) {
  // The financial entry and the supporting evidence commit together.
  const charge = await tx.charge.create({ data: {
    contractId: contract.id, kind: "PENALTY", amount: event.originalAmount, dueAt: now,
    periodStart: event.occurredAt, periodEnd: event.windowEnd ?? event.occurredAt,
    overdueLoggedAt: now, createdAt: now,
    penalty: { create: event },
  }, select: { penalty: { select: { id: true } } } });
  await tx.bikeEvent.create({ data: {
    bikeId: contract.bikeId, kind: "penalty", text: `Штраф ${rub(event.originalAmount)} · ${penaltyLabel(event.code)}`, createdAt: now,
  } });
  return charge.penalty!.id;
}

export async function addManualPenalty(input: {
  contractId: number; code: ManualPenaltyCode; occurredAt: Date; basis: string; requestId: string;
}, actor: Actor, now = new Date()) {
  if (!Object.hasOwn(MANUAL_PENALTIES, input.code)) throw new DomainError("Выберите основание из списка");
  const basis = reason(input.basis);
  const occurredAt = startOfDay(input.occurredAt);
  if (!Number.isFinite(+occurredAt) || occurredAt > now) throw new DomainError("Проверьте дату события");
  const fingerprint = createHash("sha256").update(basis.normalize("NFKC").toLowerCase()).digest("hex");
  const eventKey = `manual:${input.contractId}:${input.code}:${occurredAt.toISOString()}:${fingerprint}`;
  return sqliteWrite(async (tx) => {
    const replay = await tx.penalty.findUnique({ where: { requestId: input.requestId } });
    if (replay) {
      if (replay.eventKey !== eventKey || replay.actorId !== actor.uid) throw new DomainError("Этот запрос уже использован для другого штрафа");
      return { id: replay.id, replayed: true };
    }
    const duplicate = await tx.penalty.findUnique({ where: { eventKey } });
    if (duplicate) throw new DomainError("Штраф с этой датой и основанием уже зарегистрирован");
    const contract = await tx.contract.findUnique({
      where: { id: input.contractId },
      include: { rentalImport: { select: { createdAt: true } } },
    });
    if (!contract || contract.status !== "ACTIVE") throw new DomainError("Новый штраф можно начислить только по действующей аренде");
    if (occurredAt < startOfDay(contract.rentalImport?.createdAt ?? contract.startAt)) {
      throw new DomainError("Дата события предшествует регистрации аренды в CRM");
    }
    const id = await postPenalty(tx, contract, {
      eventKey, requestId: input.requestId, code: input.code, basis, occurredAt,
      originalAmount: MANUAL_PENALTIES[input.code].amount, actorId: actor.uid, actorName: actor.name, createdAt: now,
    }, now);
    return { id, replayed: false };
  });
}

export async function correctPenalty(input: {
  penaltyId: number; contractId: number; amount: number; expectedAmount: number; basis: string; requestId: string;
}, actor: Actor, now = new Date()) {
  const basis = reason(input.basis);
  if (!Number.isSafeInteger(input.amount) || input.amount < 0) throw new DomainError("Укажите сумму целым числом рублей");
  return sqliteWrite(async (tx) => {
    const replay = await tx.penaltyCorrection.findUnique({
      where: { requestId: input.requestId }, include: { penalty: { include: { charge: { select: { contractId: true } } } } },
    });
    if (replay) {
      if (replay.penaltyId !== input.penaltyId || replay.penalty.charge.contractId !== input.contractId || replay.actorId !== actor.uid ||
          replay.before !== input.expectedAmount || replay.after !== input.amount || replay.basis !== basis) {
        throw new DomainError("Этот запрос уже использован для другой корректировки");
      }
      return { id: replay.id, replayed: true };
    }
    const penalty = await tx.penalty.findFirst({
      where: { id: input.penaltyId, charge: { contractId: input.contractId, kind: "PENALTY" } },
      include: { charge: true },
    });
    if (!penalty) throw new DomainError("Штраф не найден");
    const { charge } = penalty;
    if (charge.amount !== input.expectedAmount) throw new DomainError("Сумма уже изменилась. Обновите карточку");
    if (input.amount > charge.amount) throw new DomainError("Корректировка может только уменьшить штраф");
    if (input.amount === charge.amount) throw new DomainError("Укажите новую сумму штрафа");
    if (input.amount < charge.paid) throw new DomainError("Сумма ниже фактически принятой оплаты. Требуется отдельная сверка");
    const correction = await tx.penaltyCorrection.create({ data: {
      penaltyId: penalty.id, requestId: input.requestId, before: charge.amount, after: input.amount,
      basis, actorId: actor.uid, actorName: actor.name, createdAt: now,
    } });
    const settled = input.amount === charge.paid;
    await tx.charge.update({ where: { id: charge.id }, data: {
      amount: input.amount, paidAt: settled ? now : null, ...(settled ? { claimedAt: null } : {}),
    } });
    return { id: correction.id, replayed: false };
  });
}

type DelayedReturnFacts = {
  startAt: Date;
  periodDays: number;
  rentalImport: { createdAt: Date; paidThrough: Date | null; nextChargeAt: Date } | null;
  charges: { periodStart: Date; periodEnd: Date; dueAt: Date; amount: number; paid: number; paidAt: Date | null }[];
};
type PenaltyWindow = { from: Date; until: Date };
export type DelayedReturnPolicy = {
  revision: string;
  windows(facts: DelayedReturnFacts, now: Date): PenaltyWindow[];
};

// There is deliberately no runtime switch until a reviewed policy exists.
const APPROVED_DELAY_POLICY: DelayedReturnPolicy | null = null;

export async function runDelayedReturnPenalties(now = new Date(), policy: DelayedReturnPolicy | null = APPROVED_DELAY_POLICY) {
  if (!policy) return 0;
  if (!policy.revision.trim()) throw new DomainError("Не указана редакция расчёта штрафа");
  return sqliteWrite(async (tx) => {
    const active = await tx.contract.findMany({
      where: { status: "ACTIVE" },
      include: {
        rentalImport: { select: { createdAt: true, paidThrough: true, nextChargeAt: true } },
        charges: { where: { kind: "RENT" }, orderBy: { periodStart: "asc" } },
      },
    });
    let posted = 0;
    for (const contract of active) {
      const windows = policy.windows(contract, now).sort((a, b) => +a.from - +b.from);
      const cutoff = contract.rentalImport?.createdAt ?? contract.startAt;
      const past = await tx.penalty.findMany({
        where: { code: "DELAYED_RETURN", charge: { contractId: contract.id } },
        select: { occurredAt: true, windowEnd: true },
      });
      for (const { from, until } of windows) {
        if (!(from <= now && until > from)) throw new DomainError("Некорректное окно расчёта штрафа");
        if (from < cutoff) continue;
        if (past.some((row) => row.windowEnd && from < row.windowEnd && until > row.occurredAt)) continue;
        await postPenalty(tx, contract, {
          eventKey: `delay:${contract.id}:${from.toISOString()}`, occurredAt: from, windowEnd: until,
          code: "DELAYED_RETURN", basis: "Задержка возврата · п. 4.2.7",
          originalAmount: DELAYED_RETURN.amount, actorName: "Система", policyRevision: policy.revision, createdAt: now,
        }, now);
        past.push({ occurredAt: from, windowEnd: until });
        posted++;
      }
    }
    return posted;
  });
}
