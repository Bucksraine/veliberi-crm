ALTER TABLE "StarlineDevice" ADD COLUMN "boundAt" DATETIME;
ALTER TABLE "StarlineDevice" ADD COLUMN "positionFrom" DATETIME;
UPDATE "StarlineDevice" SET "boundAt" = (
  SELECT "createdAt" FROM "StarlineBindingEvent"
  WHERE "deviceId" = "StarlineDevice"."id" AND "toBikeId" = "StarlineDevice"."bikeId"
    AND "kind" IN ('LINKED','REASSIGNED','CREATED_BIKE')
  ORDER BY "id" DESC LIMIT 1
) WHERE "bikeId" IS NOT NULL;
UPDATE "StarlineDevice" SET "positionFrom" = "boundAt"
WHERE "boundAt" IS NOT NULL AND (
  SELECT COUNT(*) FROM "StarlineBindingEvent"
  WHERE "deviceId" = "StarlineDevice"."id" AND "kind" IN ('LINKED','REASSIGNED','CREATED_BIKE')
) > 1;

CREATE TABLE "StarlineRouteCache" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "tracks" TEXT,
  "expiresAt" DATETIME NOT NULL,
  "owner" TEXT NOT NULL
);
CREATE INDEX "StarlineRouteCache_expiresAt_idx" ON "StarlineRouteCache"("expiresAt");
CREATE TABLE "StarlineRouteSpend" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "deviceId" INTEGER NOT NULL,
  "seconds" INTEGER NOT NULL,
  "createdAt" DATETIME NOT NULL
);
CREATE INDEX "StarlineRouteSpend_createdAt_deviceId_idx" ON "StarlineRouteSpend"("createdAt", "deviceId");
