import type { StarlineDevice } from "@prisma/client";

export function hasBikeFix<T extends Pick<StarlineDevice, "bikeId" | "lat" | "lng" | "fixAt" | "positionFrom">>(
  device: T, now: Date,
): device is T & { lat: number; lng: number; fixAt: Date } {
  const { lat, lng, fixAt, positionFrom } = device;
  return device.bikeId !== null && lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)
    && fixAt !== null && +fixAt <= +now && (!positionFrom || fixAt >= positionFrom);
}

type DeviceStatus = { connection: string; lastSeenAt: Date; missingSince: Date | null };
const STALE_MS = 15 * 60_000;

export function gpsLabel(device: DeviceStatus, syncStatus: string, now: Date) {
  if (device.missingSince) return "Нет в списке StarLine";
  if (syncStatus === "ERROR" || +now - +device.lastSeenAt > STALE_MS) {
    return "Данные GPS устарели" + (device.connection === "ONLINE" ? " · был на связи"
      : device.connection === "OFFLINE" ? " · был не на связи" : "");
  }
  if (device.connection === "ONLINE") return "StarLine на связи";
  if (device.connection === "OFFLINE") return "StarLine не на связи";
  return "Связь StarLine неизвестна";
}

export function staleFix(fixAt: Date, now: Date) {
  return +now - +fixAt > STALE_MS;
}
