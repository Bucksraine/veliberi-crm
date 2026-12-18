import { randomUUID } from "node:crypto";
import { db } from "./db";
import { sqliteWrite } from "./sqlite-write";
import { StarlineError, type StarlineAdapter, type StarlineTracks } from "./starline-api";
import { configuredStarline, starlineAccountId } from "./starline-sync";

const DAY_SECONDS = 86_400;
const WINDOW = 10 * 60_000;
const LEASE = 2 * 60_000;
const TTL = 60 * 60_000;
export class RouteError extends Error {}

export async function starlineRoute(
  code: string, from: number, to: number,
  source: Pick<StarlineAdapter, "ways"> | null = configuredStarline(),
  now = new Date(),
) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to <= from
    || to - from > DAY_SECONDS || from >= Math.floor(+now / 1000)) {
    throw new RouteError("Укажите прошедший период продолжительностью до 24 часов");
  }
  const account = await starlineAccountId();
  const owner = randomUUID();
  const end = Math.min(to, Math.floor(+now / 1000));
  const slot = await sqliteWrite(async (tx) => {
    const device = await tx.starlineDevice.findFirst({
      where: { bike: { code } }, select: { id: true, externalId: true, boundAt: true, version: true, bikeId: true },
    });
    if (!device?.boundAt) throw new RouteError("Для этого велосипеда нет подтверждённой привязки StarLine");
    const begin = Math.max(from, Math.ceil(+device.boundAt / 1000));
    if (end <= begin) return { empty: true } as const;

    const key = [device.id, device.bikeId, device.version, +device.boundAt, begin, end].join(":");
    const existing = await tx.starlineRouteCache.findUnique({ where: { key } });
    if (existing && +existing.expiresAt > +now) {
      if (existing.tracks === null) throw new RouteError("Маршрут уже загружается. Повторите чуть позже");
      return { cached: JSON.parse(existing.tracks) as StarlineTracks, begin, end };
    }
    if (!source || !account) throw new RouteError("StarLine не настроен или ещё не выполнено обновление списка устройств");
    const cutoff = new Date(+now - WINDOW);
    await tx.starlineRouteSpend.deleteMany({ where: { createdAt: { lte: cutoff } } });
    await tx.starlineRouteCache.deleteMany({ where: { expiresAt: { lte: now } } });
    const usage = await tx.starlineRouteSpend.aggregate({
      where: { deviceId: device.id }, _sum: { seconds: true }, _min: { createdAt: true },
    });
    const seconds = end - begin;
    if ((usage._sum.seconds ?? 0) + seconds > DAY_SECONDS) {
      throw new StarlineError("LIMIT", new Date(+(usage._min.createdAt ?? now) + WINDOW));
    }
    await tx.starlineRouteSpend.create({ data: { deviceId: device.id, seconds, createdAt: now } });
    await tx.starlineRouteCache.create({ data: { key, owner, expiresAt: new Date(+now + LEASE) } });
    return { key, begin, end, device };
  });
  if ("empty" in slot) return { tracks: [], begin: end, end, clipped: true };
  if ("cached" in slot && slot.cached) return { tracks: slot.cached, begin: slot.begin, end: slot.end, clipped: slot.begin > from };

  try {
    const tracks = await source!.ways(slot.device.externalId, account!, slot.begin, slot.end);
    await sqliteWrite(async (tx) => {
      const current = await tx.starlineDevice.findUnique({ where: { id: slot.device.id } });
      if (!current || current.version !== slot.device.version || current.bikeId !== slot.device.bikeId
        || +(current.boundAt ?? 0) !== +slot.device.boundAt!) {
        throw new RouteError("Привязка изменилась. Обновите карту");
      }
      const result = await tx.starlineRouteCache.updateMany({
        where: { key: slot.key, owner }, data: { tracks: JSON.stringify(tracks), expiresAt: new Date(+now + TTL) },
      });
      if (!result.count) throw new RouteError("Загрузка маршрута устарела. Повторите запрос");
    });
    return { tracks, begin: slot.begin, end: slot.end, clipped: slot.begin > from };
  } catch (error) {
    await sqliteWrite((tx) => tx.starlineRouteCache.deleteMany({ where: { key: slot.key, owner } }));
    throw error;
  }
}
