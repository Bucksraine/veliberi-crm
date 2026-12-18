import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { balanceOf, outstanding, payableWhere } from "../balance";
import { rub } from "../money";
import { sqliteWrite } from "../sqlite-write";
import type { ActiveTelegramPolicy } from "./config";
import { clientChatAllowed } from "./config";
import { enqueueTelegram } from "./delivery";
import { escapeTelegram } from "./messages";

type PaymentSelection = { chargeId: number; kind: "charge" | "debt" };

export async function paymentSelection(chatId: string, selection: PaymentSelection, now = new Date(), tx: Prisma.TransactionClient = db) {
  const anchor = await tx.charge.findFirst({
    where: { id: selection.chargeId, contract: { client: { telegramChatId: chatId, telegramVerifiedAt: { not: null } } } },
    include: { contract: { select: { clientId: true, bike: { select: { code: true } } } } },
  });
  if (!anchor) return null;
  const charges = selection.kind === "charge" ? [anchor] : await tx.charge.findMany({
    where: { contractId: anchor.contractId, paidAt: null, ...payableWhere(now) },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
  });
  const open = charges.filter((charge) => outstanding(charge));
  const balance = balanceOf(open);
  return {
    amount: balance.total, balance, chargeId: open[0]?.id,
    contractId: anchor.contractId, clientId: anchor.contract.clientId, bike: anchor.contract.bike.code, open,
  };
}

export async function reportTelegramPayment(policy: ActiveTelegramPolicy, chatId: string, selection: PaymentSelection, now = new Date()) {
  if (!clientChatAllowed(policy, chatId)) return "unavailable";
  return sqliteWrite(async (tx) => {
    const current = await paymentSelection(chatId, selection, now, tx);
    if (!current) return "unavailable";
    if (!current.chargeId) return "settled";
    const changed = await tx.charge.updateMany({
      where: { id: current.chargeId, paidAt: null, claimedAt: null },
      data: { claimedAt: now },
    });
    if (!changed.count) return "reported";
    await tx.botMessage.create({
      data: {
        clientId: current.clientId, chargeId: current.chargeId, kind: "payment_claim",
        direction: "in", text: "Арендатор сообщил об оплате", status: "RECEIVED", createdAt: now,
      },
    });
    await enqueueTelegram(policy, {
      key: `claim:${current.contractId}:${current.chargeId}:${now.getTime()}`,
      kind: "admin_claim",
      text: `Арендатор ${escapeTelegram(current.bike)} сообщил об оплате. Остаток на момент заявления — ${rub(current.amount)}. Проверьте поступление в CRM.`,
    }, now, tx);
    return "new";
  });
}
