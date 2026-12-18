import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { DomainError } from "../billing";
import { db } from "../db";
import { sqliteWrite } from "../sqlite-write";
import { BOT_USERNAME, privateChatId } from "./config";

const LINK_MS = 30 * 60_000;
const MAX_APPROVAL_ATTEMPTS = 5;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

function approvalDigest(linkId: number, code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("Telegram link signing is unavailable");
  return createHmac("sha256", secret).update(`telegram-approval:${linkId}:${code}`).digest("hex");
}

export async function issueTelegramLink(clientId: number, actorId: number, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + LINK_MS);
  await sqliteWrite(async (tx) => {
    const client = await tx.client.findUniqueOrThrow({ where: { id: clientId } });
    if (client.telegramVerifiedAt) throw new DomainError("Отключите текущий аккаунт перед созданием новой ссылки");
    const revoked = await tx.telegramLink.updateMany({
      where: { clientId, revokedAt: null, approvedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, approvalDigest: null },
    });
    if (revoked.count) await tx.telegramLinkEvent.create({ data: { clientId, actorId, kind: "REVOKED", createdAt: now } });
    await tx.telegramLink.create({ data: { clientId, issuedBy: actorId, digest: digest(token), expiresAt, createdAt: now } });
    await tx.telegramLinkEvent.create({ data: { clientId, actorId, kind: "ISSUED", createdAt: now } });
  });
  return { url: `https://t.me/${BOT_USERNAME}?start=${token}`, expiresAt: expiresAt.toISOString() };
}

export async function claimTelegramLink(token: string, chatId: string, now = new Date()): Promise<string | null> {
  if (!/^[\w-]{43}$/.test(token) || !privateChatId(chatId)) return null;
  return sqliteWrite(async (tx) => {
    const link = await tx.telegramLink.findUnique({ where: { digest: digest(token) }, include: { client: true } });
    if (!link || link.expiresAt <= now || link.revokedAt || link.claimedAt || link.client.telegramVerifiedAt) return null;
    const owner = await tx.client.findUnique({ where: { telegramChatId: chatId } });
    if (owner && owner.id !== link.clientId) return null;
    const pending = await tx.telegramLink.findFirst({
      where: { claimedChatId: chatId, approvedAt: null, revokedAt: null, expiresAt: { gt: now } },
    });
    if (pending) return null;
    const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
    await tx.telegramLink.update({ where: { id: link.id }, data: { claimedAt: now, claimedChatId: chatId, approvalDigest: approvalDigest(link.id, code) } });
    await tx.telegramLinkEvent.create({ data: { clientId: link.clientId, chatId, kind: "CLAIMED", createdAt: now } });
    return code;
  });
}

export async function approveTelegramLink(clientId: number, actorId: number, code: string, now = new Date()): Promise<boolean> {
  if (!/^\d{8}$/.test(code)) return false;
  return sqliteWrite(async (tx) => {
    const link = await tx.telegramLink.findFirst({
      where: { clientId, claimedAt: { not: null }, revokedAt: null, approvedAt: null, expiresAt: { gt: now } },
      orderBy: { id: "desc" }, include: { client: true },
    });
    if (!link?.approvalDigest || !link.claimedChatId || link.client.telegramVerifiedAt) return false;
    const match = timingSafeEqual(Buffer.from(link.approvalDigest, "hex"), Buffer.from(approvalDigest(link.id, code), "hex"));
    if (!match) {
      const revoke = link.approvalAttempts + 1 >= MAX_APPROVAL_ATTEMPTS;
      await tx.telegramLink.update({ where: { id: link.id }, data: {
        approvalAttempts: { increment: 1 }, ...(revoke ? { revokedAt: now, approvalDigest: null } : {}),
      } });
      if (revoke) await tx.telegramLinkEvent.create({ data: { clientId, actorId, kind: "REVOKED", createdAt: now } });
      return false;
    }
    const owner = await tx.client.findUnique({ where: { telegramChatId: link.claimedChatId } });
    if (owner && owner.id !== clientId) return false;
    await tx.client.update({ where: { id: clientId }, data: {
      telegramChatId: link.claimedChatId, telegramVerifiedAt: now, botLinkedAt: now, telegramBlockedAt: null,
    } });
    await tx.telegramLink.update({ where: { id: link.id }, data: { approvedAt: now, approvalDigest: null } });
    await tx.telegramLinkEvent.create({ data: { clientId, actorId, chatId: link.claimedChatId, kind: "LINKED", createdAt: now } });
    return true;
  });
}

export async function revokeTelegramLinks(clientId: number, actorId: number, unlink: boolean, now = new Date()) {
  await sqliteWrite(async (tx) => {
    const client = await tx.client.findUniqueOrThrow({ where: { id: clientId } });
    const result = await tx.telegramLink.updateMany({
      where: { clientId, approvedAt: null, revokedAt: null }, data: { revokedAt: now, approvalDigest: null },
    });
    if (result.count) await tx.telegramLinkEvent.create({ data: { clientId, actorId, kind: "REVOKED", createdAt: now } });
    if (!unlink || !client.telegramChatId) return;
    await tx.client.update({ where: { id: clientId }, data: {
      telegramChatId: null, telegramVerifiedAt: null, botLinkedAt: null, telegramBlockedAt: null,
    } });
    await tx.telegramLinkEvent.create({ data: { clientId, actorId, chatId: client.telegramChatId, kind: "UNLINKED", createdAt: now } });
  });
}

export function verifiedTelegramClient(chatId: string) {
  return db.client.findFirst({ where: { telegramChatId: chatId, telegramVerifiedAt: { not: null } } });
}
