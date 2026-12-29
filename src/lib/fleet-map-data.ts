import type { StarlineDevice } from "@prisma/client";
import { balanceOf, isDebt, isPayable } from "./balance";
import { db } from "./db";
import type { FleetMapBike } from "./fleet-map";
import { rentalNumber } from "./rental-label";
import { starlineHealth, type StarlineHealth } from "./starline-sync";
import { gpsLabel, hasBikeFix, staleFix } from "./starline-view";

type SyncHealth = Awaited<ReturnType<typeof starlineHealth>>;
export async function fleetMapData(now: Date) {
  const [bikes, sync] = await Promise.all([
    db.bike.findMany({
      include: { contracts: { where: { status: "ACTIVE" }, include: {
        client: { select: { id: true, fullName: true } }, rentalImport: true, charges: { where: { paidAt: null } },
      } }, starlineDevice: true },
      orderBy: { code: "asc" },
    }),
    starlineHealth(),
  ]);
  return { bikes: bikes.map((bike) => fleetMapBike(bike, sync, now)), sync: fleetSyncLabel(sync) };
}

type MapBikeInput = { code: string; status: string; starlineDevice: StarlineDevice | null; contracts: {
  id: number; number: number; rentalImport: Parameters<typeof rentalNumber>[0]["rentalImport"];
  client: { id: number; fullName: string };
  charges: { kind: string; dueAt: Date; amount: number; paid: number }[];
}[] };

export function fleetMapBike(bike: MapBikeInput, sync: SyncHealth, now: Date): FleetMapBike {
  const contract = bike.contracts[0];
  const charges = contract?.charges ?? [];
  const device = bike.starlineDevice;
  const position = device && hasBikeFix(device, now) ? {
    lat: device.lat, lng: device.lng, at: +device.fixAt, speed: device.speedKmh,
    accuracy: device.accuracyM, stale: staleFix(device.fixAt, now),
  } : null;
  const labels: Record<string, string> = { STOCK: "На складе", RENTED: "В аренде", SERVICE: "В ремонте", REVIEW: "Требует сверки" };
  return {
    code: bike.code, label: labels[bike.status] ?? "Статус не подтверждён",
    kind: charges.some((charge) => isDebt(charge, now)) ? "debt" : bike.status === "RENTED" ? "rent" : "stock",
    gps: device ? gpsLabel(device, sync.status, now) : "Трекер не привязан",
    connection: device && sync.status !== "ERROR" && !device.missingSince && !staleFix(device.lastSeenAt, now) ? device.connection : "UNKNOWN",
    position, hasHistory: !!device?.boundAt,
    client: contract && { id: contract.client.id, name: contract.client.fullName },
    contract: contract && { id: contract.id, label: rentalNumber(contract) },
    debt: balanceOf(charges.filter((charge) => isPayable(charge, now))).total,
  };
}

export function fleetSyncLabel(sync: Pick<StarlineHealth, "error" | "status">) {
  const state = sync.error === "LIMIT" ? "Запросы StarLine приостановлены по лимиту"
    : sync.error === "INTERACTION" || sync.error === "UNAUTHORIZED" ? "Требуется вход в StarLine (SMS или CAPTCHA)"
    : sync.status === "ERROR" ? "Обновление StarLine недоступно"
    : sync.status === "NOT_RUN" ? "Обновлений StarLine пока нет" : "StarLine";
  return process.env.STARLINE_POLL_APPROVED === "1" ? state : state + " · автоопрос выключен";
}

export function crmTilePath() {
  const path = process.env.CRM_MAP_TILE_PATH;
  return path && /^\/(?:[a-zA-Z0-9_-]+\/)+\{z\}\/\{x\}\/\{y\}\.(?:png|webp|jpg)$/.test(path) ? path : null;
}

export function crmArchivePath() {
  const path = process.env.CRM_MAP_PMTILES_PATH;
  return path && /^\/map-data\/[a-zA-Z0-9_-]+\.pmtiles$/.test(path) ? path : null;
}
