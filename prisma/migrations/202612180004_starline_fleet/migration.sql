PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;

-- CreateTable
CREATE TABLE "StarlineDevice" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "externalId" TEXT NOT NULL,
    "alias" TEXT,
    "typeCode" INTEGER,
    "bikeId" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "importedAt" DATETIME,
    "lastSeenAt" DATETIME NOT NULL,
    "missingSince" DATETIME,
    "connection" TEXT NOT NULL,
    "activityAt" DATETIME,
    "lat" REAL,
    "lng" REAL,
    "fixAt" DATETIME,
    "speedKmh" REAL,
    "accuracyM" REAL,
    "voltageV" REAL,
    "trackerPercent" REAL,
    "telemetryAt" DATETIME,
    "detailCheckedAt" DATETIME,
    CONSTRAINT "StarlineDevice_bikeId_fkey" FOREIGN KEY ("bikeId") REFERENCES "Bike" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StarlineBindingEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "deviceId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "fromBikeId" INTEGER,
    "fromBikeCode" TEXT,
    "toBikeId" INTEGER,
    "toBikeCode" TEXT,
    "actorId" INTEGER NOT NULL,
    "actorName" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StarlineBindingEvent_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "StarlineDevice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
CREATE TABLE "new_Bike" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'STOCK',
    "model" TEXT NOT NULL DEFAULT 'Электровелосипед',
    "lat" REAL,
    "lng" REAL,
    "battery" INTEGER NOT NULL DEFAULT 100,
    "mileageToday" REAL NOT NULL DEFAULT 0,
    "gpsUpdatedAt" DATETIME,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "lockedAt" DATETIME,
    "guard" BOOLEAN NOT NULL DEFAULT false,
    "guardLat" REAL,
    "guardLng" REAL,
    "guardAlarmAt" DATETIME,
    "bikeModelId" INTEGER,
    "pointId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Bike_bikeModelId_fkey" FOREIGN KEY ("bikeModelId") REFERENCES "BikeModel" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Bike_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "RentalPoint" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Bike" ("battery", "bikeModelId", "code", "createdAt", "gpsUpdatedAt", "guard", "guardAlarmAt", "guardLat", "guardLng", "id", "lat", "lng", "locked", "lockedAt", "mileageToday", "model", "pointId", "status") SELECT "battery", "bikeModelId", "code", "createdAt", "gpsUpdatedAt", "guard", "guardAlarmAt", "guardLat", "guardLng", "id", "lat", "lng", "locked", "lockedAt", "mileageToday", "model", "pointId", "status" FROM "Bike";
DROP TABLE "Bike";
ALTER TABLE "new_Bike" RENAME TO "Bike";
CREATE UNIQUE INDEX "Bike_code_key" ON "Bike"("code");
-- CreateIndex
CREATE UNIQUE INDEX "StarlineDevice_externalId_key" ON "StarlineDevice"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "StarlineDevice_bikeId_key" ON "StarlineDevice"("bikeId");

-- CreateIndex
CREATE INDEX "StarlineBindingEvent_deviceId_id_idx" ON "StarlineBindingEvent"("deviceId", "id");

CREATE TRIGGER "StarlineBindingEvent_immutable_update" BEFORE UPDATE ON "StarlineBindingEvent"
BEGIN SELECT RAISE(ABORT, 'StarLine binding evidence is immutable'); END;
CREATE TRIGGER "StarlineBindingEvent_immutable_delete" BEFORE DELETE ON "StarlineBindingEvent"
BEGIN SELECT RAISE(ABORT, 'StarLine binding evidence is immutable'); END;

COMMIT;
PRAGMA foreign_keys=ON;
