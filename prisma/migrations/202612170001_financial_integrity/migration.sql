BEGIN IMMEDIATE;

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN "closureAudit" JSONB;

-- CreateTable
CREATE TABLE "PaymentOperation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "requestId" TEXT,
    "contractId" INTEGER NOT NULL,
    "targetChargeId" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actorId" INTEGER,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentOperation_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RentalImport" (
    "contractId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sourceNumber" TEXT,
    "sourceNumberKey" TEXT,
    "rentalKey" TEXT NOT NULL,
    "paidFrom" DATETIME,
    "paidThrough" DATETIME,
    "openingDebt" INTEGER NOT NULL,
    "openingDueAt" DATETIME,
    "nextChargeAt" DATETIME NOT NULL,
    "actorId" INTEGER NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RentalImport_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Keep existing charges, allocations and their foreign keys in place.
ALTER TABLE "Charge" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'RENT';
DROP INDEX "Charge_contractId_periodStart_key";
CREATE UNIQUE INDEX "Charge_contractId_periodStart_kind_key" ON "Charge"("contractId", "periodStart", "kind");
ALTER TABLE "Payment" ADD COLUMN "operationId" INTEGER CONSTRAINT "Payment_operationId_fkey"
    REFERENCES "PaymentOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Payment_operationId_idx" ON "Payment"("operationId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOperation_requestId_key" ON "PaymentOperation"("requestId");

-- CreateIndex
CREATE INDEX "PaymentOperation_contractId_createdAt_idx" ON "PaymentOperation"("contractId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RentalImport_sourceNumberKey_key" ON "RentalImport"("sourceNumberKey");

-- CreateIndex
CREATE UNIQUE INDEX "RentalImport_rentalKey_key" ON "RentalImport"("rentalKey");


-- Enforce one active rental per bike independently of the app.
CREATE UNIQUE INDEX "Contract_one_active_bike" ON "Contract"("bikeId") WHERE "status" = 'ACTIVE';

COMMIT;
