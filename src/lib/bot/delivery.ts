import { GrammyError, HttpError, type Api } from "grammy";
import type { BotMessage, Prisma } from "@prisma/client";
import { db } from "../db";
import { mskHour, startOfDay } from "../dates";
import { sqliteWrite } from "../sqlite-write";
import { clientChatAllowed, type ActiveTelegramPolicy, type TelegramPolicy } from "./config";
import { paymentButtons, type InlineMarkup } from "./messages";
import { getApprovedSbpLink } from "../sbp";
import { balanceOf, balanceParts, debtWhere, outstanding, payableWhere } from "../balance";

type Message = {
  key: string;
  clientId?: number;
  chargeId?: number;
  contractId?: number;
  expectedBalance?: number;
  expectedBalanceParts?: string;
  renewal?: { id: number; balance: number };
  kind: string;
  text: string;
  buttons?: InlineMarkup;
};

const LEASE_MS = 120_000;
const MAX_ATTEMPTS = 4;
const DAY_MS = 86_400_000;

export async function enqueueTelegram(
  policy: TelegramPolicy, message: Message, now = new Date(), tx?: Prisma.TransactionClient,
): Promise<BotMessage | null> {
  if (policy.mode === "off") return null;
  if (!tx) return sqliteWrite((transaction) => enqueueTelegram(policy, message, now, transaction));
  const client = message.clientId ? await tx.client.findUnique({
    where: { id: message.clientId }, select: { telegramChatId: true, telegramVerifiedAt: true, telegramBlockedAt: true },
  }) : null;
  const chat = message.clientId ? client?.telegramChatId ?? null : policy.adminChatId;
  if (message.clientId && (!client || !client.telegramVerifiedAt || client.telegramBlockedAt || !clientChatAllowed(policy, chat))) return null;
  if (!chat) return null;
  const deliveryKey = `${policy.mode}:${message.key}`;
  const row = await tx.botMessage.upsert({
    where: { deliveryKey }, update: {}, create: {
      deliveryKey, kind: message.kind, clientId: message.clientId, chargeId: message.chargeId,
      deliveryContractId: message.contractId, expectedBalance: message.expectedBalance,
      expectedBalanceParts: message.expectedBalanceParts,
      expectedRenewalId: message.renewal?.id, expectedRenewalBalance: message.renewal?.balance,
      deliveryScope: policy.mode, deliveryChatId: chat, deliveryVerifiedAt: client?.telegramVerifiedAt,
      status: "QUEUED", text: message.text, deliveryMarkup: message.buttons,
      createdAt: now, nextAttemptAt: now, expiresAt: new Date(startOfDay(now).getTime() + DAY_MS),
    },
  });
  return row;
}

export type DeliveryFailure =
  | { kind: "retry"; reason: string; seconds?: number }
  | { kind: "blocked" | "failed" | "unknown"; reason: string };

export class TelegramDeliveryError extends Error {
  constructor(readonly delivery: DeliveryFailure) { super(delivery.reason); }
}

export function classifyTelegramError(error: unknown): DeliveryFailure {
  if (error instanceof TelegramDeliveryError) return error.delivery;
  if (error instanceof GrammyError) {
    if (error.error_code === 429) return {
      kind: "retry", reason: "RATE_LIMITED", seconds: Math.max(1, error.parameters.retry_after ?? 30),
    };
    if (error.error_code === 403 || (error.error_code === 400 && /chat not found|user is deactivated/i.test(error.description))) {
      return { kind: "blocked", reason: "CHAT_UNAVAILABLE" };
    }
    if (error.error_code === 500 || error.error_code === 503) return { kind: "retry", reason: "API_UNAVAILABLE" };
    if (error.error_code >= 500) return { kind: "unknown", reason: "GATEWAY_UNCERTAIN" };
    return { kind: "failed", reason: `API_${error.error_code}` };
  }
  if (error instanceof HttpError) {
    const cause = error.error as { code?: string; cause?: { code?: string } } | undefined;
    if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(cause?.code ?? cause?.cause?.code ?? "")) {
      return { kind: "retry", reason: "NETWORK_UNAVAILABLE" };
    }
  }
  return { kind: "unknown", reason: "DELIVERY_UNCERTAIN" };
}

export type TelegramTransport = (chat: string, text: string, markup?: InlineMarkup) => Promise<string>;

export function telegramTransport(api: Api): TelegramTransport {
  return async (chat, text, markup) => String((await api.sendMessage(chat, text, {
    parse_mode: "HTML", reply_markup: markup,
  })).message_id);
}

async function claimQueued(policy: ActiveTelegramPolicy, now: Date) {
  return sqliteWrite(async (tx) => {
    const scope = { deliveryScope: policy.mode };
    await tx.botMessage.updateMany({
      where: { ...scope, status: "SENDING", lastAttemptAt: { lte: new Date(now.getTime() - LEASE_MS) } },
      data: { status: "UNKNOWN", error: "PROCESS_INTERRUPTED" },
    });
    await tx.botMessage.updateMany({
      where: { ...scope, status: { in: ["QUEUED", "RETRY"] }, expiresAt: { lte: now } },
      data: { status: "SKIPPED", error: "EXPIRED" },
    });
    const pause = await tx.setting.findUnique({ where: { key: `telegram.pause.${policy.mode}` } });
    if (pause && Number(pause.value) > now.getTime()) return null;
    const capped = await tx.botMessage.count({ where: { ...scope, firstAttemptAt: { gte: startOfDay(now) } } }) >= policy.dailyLimit;
    // At most one outbound call at a time per scope, even across processes.
    if (await tx.botMessage.findFirst({ where: { ...scope, OR: [
      { status: "SENDING" }, { lastAttemptAt: { gt: new Date(now.getTime() - 1500) } },
    ] }, select: { id: true } })) return null;
    const row = await tx.botMessage.findFirst({
      where: {
        ...scope, status: { in: ["QUEUED", "RETRY"] }, nextAttemptAt: { lte: now }, expiresAt: { gt: now },
        ...(capped ? { firstAttemptAt: { not: null } } : {}),
      },
      orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    });
    if (!row) return null;
    return tx.botMessage.update({ where: { id: row.id }, data: {
      status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, firstAttemptAt: row.firstAttemptAt ?? now,
    } });
  });
}

async function stillEligible(policy: ActiveTelegramPolicy, row: BotMessage, now: Date) {
  const rules = { before: "remindBefore", due: "remindOnDay", overdue: "remindOverdue", admin_digest: "notifyAdmin" } as const;
  const rule = rules[row.kind as keyof typeof rules];
  if (rule) {
    const settings = await db.botSettings.findUnique({ where: { id: 1 } });
    if (!settings?.[rule] || mskHour(now) < settings.sendHour || (row.expectedRenewalId && !settings.remindBefore)) return false;
  }
  if (!row.clientId) return !row.deliveryVerifiedAt && row.deliveryChatId === policy.adminChatId && !!policy.adminChatId;
  const client = await db.client.findUnique({ where: { id: row.clientId }, select: {
    telegramChatId: true, telegramVerifiedAt: true, telegramBlockedAt: true,
  } });
  if (!client || client.telegramBlockedAt || !clientChatAllowed(policy, client.telegramChatId) ||
      client.telegramChatId !== row.deliveryChatId || !client.telegramVerifiedAt ||
      +client.telegramVerifiedAt !== Number(row.deliveryVerifiedAt)) return false;
  if (row.expectedBalance === null) return true;
  const contract = await db.contract.findFirst({ where: { id: row.deliveryContractId ?? 0, clientId: row.clientId } });
  if (!contract || (["before", "due"].includes(row.kind) && contract.status !== "ACTIVE")) return false;
  if (row.expectedRenewalId) {
    if (contract.status !== "ACTIVE") return false;
    const renewal = await db.charge.findFirst({
      where: { id: row.expectedRenewalId, contractId: contract.id, kind: "RENT", paidAt: null },
      select: { amount: true, paid: true },
    });
    if (!renewal || outstanding(renewal) !== row.expectedRenewalBalance) return false;
  }
  const overdue = ["overdue", "manual_overdue"].includes(row.kind);
  const selection = row.expectedBalanceParts ? payableWhere(now) : debtWhere(now);
  const charges = await db.charge.findMany({
    where: { contractId: contract.id, paidAt: null, ...(overdue ? selection : { id: row.chargeId ?? 0 }) },
    select: { kind: true, amount: true, paid: true },
  });
  const current = balanceOf(charges);
  return current.total === row.expectedBalance && (!row.expectedBalanceParts || balanceParts(current) === row.expectedBalanceParts);
}

export async function deliverTelegram(policy: ActiveTelegramPolicy, send: TelegramTransport, now = new Date()) {
  const row = await claimQueued(policy, now);
  if (!row) return null;
  if (!row.deliveryChatId || !(await stillEligible(policy, row, now))) {
    return db.botMessage.update({ where: { id: row.id }, data: { status: "SKIPPED", error: "RECIPIENT_OR_BALANCE_CHANGED" } });
  }
  let messageId: string;
  try {
    const markup = row.chargeId && row.deliveryMarkup
      ? paymentButtons(row.chargeId, ["overdue", "manual_overdue"].includes(row.kind) ? "debt" : "charge", await getApprovedSbpLink())
      : (row.deliveryMarkup as InlineMarkup | null) ?? undefined;
    messageId = await send(row.deliveryChatId, row.text, markup);
  } catch (error) {
    const failure = classifyTelegramError(error);
    const next = new Date(now.getTime() + (failure.kind === "retry" ? failure.seconds ?? 30 * 2 ** (row.attempts - 1) : 0) * 1000);
    const retry = failure.kind === "retry" && row.attempts < MAX_ATTEMPTS && row.expiresAt !== null && next < row.expiresAt;
    return sqliteWrite(async (tx) => {
      if (failure.kind === "retry" && failure.reason === "RATE_LIMITED") {
        await tx.setting.upsert({ where: { key: `telegram.pause.${policy.mode}` },
          create: { key: `telegram.pause.${policy.mode}`, value: String(+next) }, update: { value: String(+next) } });
      }
      if (failure.kind === "blocked" && row.clientId && row.deliveryVerifiedAt) await tx.client.updateMany({
        where: { id: row.clientId, telegramChatId: row.deliveryChatId, telegramVerifiedAt: row.deliveryVerifiedAt },
        data: { telegramBlockedAt: now },
      });
      return tx.botMessage.update({ where: { id: row.id }, data: {
        status: retry ? "RETRY" : failure.kind === "blocked" ? "BLOCKED" : failure.kind === "unknown" ? "UNKNOWN" : "FAILED",
        error: failure.reason, nextAttemptAt: retry ? next : null,
      } });
    });
  }
  // A crash between Telegram acknowledgement and this write is recovered as UNKNOWN, never auto-replayed.
  return db.botMessage.update({ where: { id: row.id }, data: {
    status: "SENT", deliveredAt: now, telegramMessageId: messageId, error: null, nextAttemptAt: null,
  } });
}
