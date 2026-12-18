import type { Prisma } from "@prisma/client";
import { startOfDay } from "./dates";

type Amount = { kind: string; amount: number; paid: number };
type TimedAmount = Amount & { dueAt: Date };
export type Balance = { rent: number; penalties: number; opening: number; total: number };

export function outstanding(charge: { amount: number; paid: number }) {
  return Math.max(0, charge.amount - charge.paid);
}

export function balanceOf(charges: Amount[]): Balance {
  const result = { rent: 0, penalties: 0, opening: 0, total: 0 };
  for (const charge of charges) {
    const left = outstanding(charge);
    if (charge.kind === "PENALTY") result.penalties += left;
    else if (charge.kind === "OPENING_BALANCE") result.opening += left;
    else result.rent += left;
    result.total += left;
  }
  return result;
}

export function debtWhere(now: Date): Prisma.ChargeWhereInput {
  return { OR: [
    { kind: "PENALTY", dueAt: { lte: now } },
    { kind: { not: "PENALTY" }, dueAt: { lt: startOfDay(now) } },
  ] };
}

export function payableWhere(now: Date): Prisma.ChargeWhereInput {
  return { OR: [
    { kind: "PENALTY", dueAt: { lte: now } },
    { kind: { not: "PENALTY" }, dueAt: { lte: startOfDay(now) } },
  ] };
}

export function isPayable(charge: TimedAmount, now: Date) {
  return outstanding(charge) > 0 && (charge.kind === "PENALTY" ? charge.dueAt <= now : charge.dueAt <= startOfDay(now));
}

export function isDebt(charge: TimedAmount, now: Date) {
  return outstanding(charge) > 0 && (charge.kind === "PENALTY" ? charge.dueAt <= now : charge.dueAt < startOfDay(now));
}

export function balanceParts(balance: Balance) {
  return JSON.stringify([balance.rent, balance.penalties, balance.opening]);
}
