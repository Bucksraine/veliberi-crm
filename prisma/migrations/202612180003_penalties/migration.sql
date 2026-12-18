BEGIN IMMEDIATE;
DROP INDEX "Charge_contractId_periodStart_kind_key";
CREATE INDEX "Charge_contractId_periodStart_kind_idx" ON "Charge" ("contractId", "periodStart", "kind");
CREATE UNIQUE INDEX "Charge_regular_period_key" ON "Charge" ("contractId", "periodStart", "kind") WHERE "kind" <> 'PENALTY';

CREATE TABLE "Penalty" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "chargeId" INTEGER NOT NULL,
  "eventKey" TEXT NOT NULL,
  "requestId" TEXT,
  "code" TEXT NOT NULL,
  "basis" TEXT NOT NULL,
  "occurredAt" DATETIME NOT NULL,
  "originalAmount" INTEGER NOT NULL,
  "actorId" INTEGER,
  "actorName" TEXT NOT NULL,
  "policyRevision" TEXT,
  "windowEnd" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Penalty_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "Charge" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Penalty_chargeId_key" ON "Penalty" ("chargeId");
CREATE UNIQUE INDEX "Penalty_eventKey_key" ON "Penalty" ("eventKey");
CREATE UNIQUE INDEX "Penalty_requestId_key" ON "Penalty" ("requestId");

CREATE TABLE "PenaltyCorrection" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "penaltyId" INTEGER NOT NULL,
  "requestId" TEXT NOT NULL,
  "before" INTEGER NOT NULL,
  "after" INTEGER NOT NULL,
  "basis" TEXT NOT NULL,
  "actorId" INTEGER NOT NULL,
  "actorName" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PenaltyCorrection_penaltyId_fkey" FOREIGN KEY ("penaltyId") REFERENCES "Penalty" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PenaltyCorrection_requestId_key" ON "PenaltyCorrection" ("requestId");
CREATE INDEX "PenaltyCorrection_penaltyId_createdAt_idx" ON "PenaltyCorrection" ("penaltyId", "createdAt");

CREATE TRIGGER "Penalty_immutable_update" BEFORE UPDATE ON "Penalty"
BEGIN SELECT RAISE(ABORT, 'Penalty evidence is immutable'); END;
CREATE TRIGGER "Penalty_immutable_delete" BEFORE DELETE ON "Penalty"
BEGIN SELECT RAISE(ABORT, 'Penalty evidence is immutable'); END;
CREATE TRIGGER "PenaltyCorrection_immutable_update" BEFORE UPDATE ON "PenaltyCorrection"
BEGIN SELECT RAISE(ABORT, 'Penalty correction is immutable'); END;
CREATE TRIGGER "PenaltyCorrection_immutable_delete" BEFORE DELETE ON "PenaltyCorrection"
BEGIN SELECT RAISE(ABORT, 'Penalty correction is immutable'); END;

ALTER TABLE "BotMessage" ADD COLUMN "expectedBalanceParts" TEXT;
ALTER TABLE "BotMessage" ADD COLUMN "expectedRenewalId" INTEGER;
ALTER TABLE "BotMessage" ADD COLUMN "expectedRenewalBalance" INTEGER;
COMMIT;
