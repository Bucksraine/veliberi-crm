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
