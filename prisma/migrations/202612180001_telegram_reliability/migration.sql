BEGIN IMMEDIATE;

-- AlterTable
ALTER TABLE "Client" ADD COLUMN "telegramBlockedAt" DATETIME;
ALTER TABLE "Client" ADD COLUMN "telegramVerifiedAt" DATETIME;

-- CreateTable
CREATE TABLE "TelegramLink" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "clientId" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedBy" INTEGER NOT NULL,
    "claimedAt" DATETIME,
    "claimedChatId" TEXT,
    "approvalDigest" TEXT,
    "approvalAttempts" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" DATETIME,
    "revokedAt" DATETIME,
    CONSTRAINT "TelegramLink_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TelegramLinkEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "clientId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" INTEGER,
    "chatId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramLinkEvent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
CREATE TABLE "new_BotSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "remindBefore" BOOLEAN NOT NULL DEFAULT true,
    "remindOnDay" BOOLEAN NOT NULL DEFAULT true,
    "remindOverdue" BOOLEAN NOT NULL DEFAULT true,
    "notifyAdmin" BOOLEAN NOT NULL DEFAULT false,
    "sendHour" INTEGER NOT NULL DEFAULT 10,
    "adminDebtDays" INTEGER NOT NULL DEFAULT 3,
    "blockAfterDays" INTEGER NOT NULL DEFAULT 3,
    "payInstructions" TEXT NOT NULL DEFAULT ''
);
INSERT INTO "new_BotSettings" ("adminDebtDays", "blockAfterDays", "id", "notifyAdmin", "payInstructions", "remindBefore", "remindOnDay", "remindOverdue", "sendHour") SELECT "adminDebtDays", "blockAfterDays", "id", "notifyAdmin", "payInstructions", "remindBefore", "remindOnDay", "remindOverdue", "sendHour" FROM "BotSettings";
UPDATE "new_BotSettings" SET "payInstructions" = '' WHERE "payInstructions" LIKE 'Перевод по СБП на номер +7 900 000-00-00 (Велибери). В комментарии укажите номер велосипеда.';
DROP TABLE "BotSettings";
ALTER TABLE "new_BotSettings" RENAME TO "BotSettings";
-- Preserve the existing journal and its foreign keys.
ALTER TABLE "BotMessage" ADD COLUMN "deliveryKey" TEXT;
ALTER TABLE "BotMessage" ADD COLUMN "deliveryChatId" TEXT;
ALTER TABLE "BotMessage" ADD COLUMN "deliveryScope" TEXT;
ALTER TABLE "BotMessage" ADD COLUMN "deliveryVerifiedAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "deliveryContractId" INTEGER;
ALTER TABLE "BotMessage" ADD COLUMN "expectedBalance" INTEGER;
ALTER TABLE "BotMessage" ADD COLUMN "deliveryMarkup" JSONB;
ALTER TABLE "BotMessage" ADD COLUMN "expiresAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "nextAttemptAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "firstAttemptAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "lastAttemptAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BotMessage" ADD COLUMN "deliveredAt" DATETIME;
ALTER TABLE "BotMessage" ADD COLUMN "telegramMessageId" TEXT;
CREATE UNIQUE INDEX "BotMessage_deliveryKey_key" ON "BotMessage"("deliveryKey");
CREATE INDEX "BotMessage_deliveryScope_status_nextAttemptAt_idx" ON "BotMessage"("deliveryScope", "status", "nextAttemptAt");
CREATE INDEX "BotMessage_deliveryScope_firstAttemptAt_idx" ON "BotMessage"("deliveryScope", "firstAttemptAt");
CREATE INDEX "BotMessage_deliveryScope_deliveryChatId_lastAttemptAt_idx" ON "BotMessage"("deliveryScope", "deliveryChatId", "lastAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramLink_digest_key" ON "TelegramLink"("digest");

-- CreateIndex
CREATE INDEX "TelegramLink_clientId_expiresAt_idx" ON "TelegramLink"("clientId", "expiresAt");

-- CreateIndex
CREATE INDEX "TelegramLinkEvent_clientId_createdAt_idx" ON "TelegramLinkEvent"("clientId", "createdAt");


COMMIT;
