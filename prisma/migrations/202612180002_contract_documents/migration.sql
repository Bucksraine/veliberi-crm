BEGIN IMMEDIATE;
ALTER TABLE "Client" ADD COLUMN "registrationAddress" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Contract" ADD COLUMN "documentFrameNumber" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Contract" ADD COLUMN "documentHandoverAddress" TEXT NOT NULL DEFAULT '';

CREATE TABLE "ContractDocument" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "contractId" INTEGER NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('GENERATED', 'SIGNED')),
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "templateHash" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" INTEGER NOT NULL,
  "actorName" TEXT NOT NULL,
  FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContractDocument_contractId_kind_version_key" ON "ContractDocument" ("contractId", "kind", "version");

CREATE TABLE "ContractDocumentFile" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "documentId" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "content" BLOB NOT NULL,
  FOREIGN KEY ("documentId") REFERENCES "ContractDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContractDocumentFile_documentId_position_key" ON "ContractDocumentFile" ("documentId", "position");

CREATE TRIGGER "ContractDocument_immutable_update" BEFORE UPDATE ON "ContractDocument"
BEGIN SELECT RAISE(ABORT, 'Contract document is immutable'); END;
CREATE TRIGGER "ContractDocument_immutable_delete" BEFORE DELETE ON "ContractDocument"
BEGIN SELECT RAISE(ABORT, 'Contract document is immutable'); END;
CREATE TRIGGER "ContractDocumentFile_immutable_update" BEFORE UPDATE ON "ContractDocumentFile"
BEGIN SELECT RAISE(ABORT, 'Contract document file is immutable'); END;
CREATE TRIGGER "ContractDocumentFile_immutable_delete" BEFORE DELETE ON "ContractDocumentFile"
BEGIN SELECT RAISE(ABORT, 'Contract document file is immutable'); END;
COMMIT;
