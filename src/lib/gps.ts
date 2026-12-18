import { db } from "./db";
import { addDays, startOfDay } from "./dates";
import { clampToMap, distanceKm, WAREHOUSE } from "./geo";
import { isDemo } from "./demo";

/**
 * Источник GPS-данных. Сейчас — демо-провайдер: двигает арендованные велосипеды
 * по району, как будто трекеры шлют координаты. Для подключения настоящего GPS SmartLink
 * реализуйте `fetchPositions()` через их API и верните `GPS_PROVIDER.demo = false`.
 */
export const GPS_PROVIDER = {
  get name() { return isDemo() ? "GPS SmartLink" : "GPS не подключён"; },
  get demo() { return isDemo(); },
};

type Position = { bikeId: number; lat: number; lng: number; battery: number; at: Date };

async function fetchPositions(now: Date): Promise<Position[]> {
  const bikes = await db.bike.findMany({ where: { status: "RENTED" } });
  return bikes.map((b) => {
    const lat = b.lat ?? WAREHOUSE.lat;
    const lng = b.lng ?? WAREHOUSE.lng;
    const battery = b.battery <= 12 ? 96 : Math.max(5, b.battery - (Math.random() < 0.5 ? 1 : 0));
    // Заблокированный стоит; остальные иногда паркуются (курьер на заказе).
    if (b.locked || b.guard || Math.random() < 0.35) return { bikeId: b.id, lat, lng, battery, at: now };
    // Случайное блуждание до ~250 м за тик, с лёгким «дрейфом», чтобы маршрут не дрожал на месте.
    const step = 0.0022;
    const angle = ((b.id * 37 + now.getMinutes() * 7) % 360) * (Math.PI / 180) + (Math.random() - 0.5) * 1.6;
    const next = clampToMap(lat + Math.sin(angle) * step * Math.random(), lng + Math.cos(angle) * step * 1.7 * Math.random());
    return { bikeId: b.id, lat: next.lat, lng: next.lng, battery, at: now };
  });
}

/**
 * Блокировка запуска через трекер. Демо — команда «проходит» сразу.
 * С API SmartLink: отправить команду блокировки/разблокировки и вернуть результат.
 */
export async function sendLockCommand(_bikeCode: string, _locked: boolean): Promise<boolean> {
  return isDemo();
}

/** Охрана: трекер следит за перемещением и датчиком наклона. Демо — команда «проходит» сразу. */
export async function sendGuardCommand(_bikeCode: string, _on: boolean): Promise<boolean> {
  return isDemo();
}

/** Велосипед стоит: есть свежие точки и смещение меньше 50 м. */
export async function isStationary(bikeId: number, now = new Date()): Promise<boolean> {
  const points = await db.gpsPoint.findMany({
    where: { bikeId, recordedAt: { gte: new Date(now.getTime() - 5 * 60_000) } },
    orderBy: { recordedAt: "asc" },
  });
  if (points.length < 2) return isDemo();
  const a = points[0];
  const b = points[points.length - 1];
  return distanceKm(a.lat, a.lng, b.lat, b.lng) < 0.05;
}

export async function syncGps(now = new Date()) {
  if (!isDemo()) return 0;
  const positions = await fetchPositions(now);
  const today = startOfDay(now);
  for (const p of positions) {
    const bike = await db.bike.findUniqueOrThrow({ where: { id: p.bikeId } });
    const dist = bike.lat === null || bike.lng === null ? 0 : distanceKm(bike.lat, bike.lng, p.lat, p.lng);
    const sameDay = bike.gpsUpdatedAt !== null && bike.gpsUpdatedAt >= today;
    await db.bike.update({
      where: { id: p.bikeId },
      data: {
        lat: p.lat,
        lng: p.lng,
        battery: p.battery,
        gpsUpdatedAt: p.at,
        mileageToday: (sameDay ? bike.mileageToday : 0) + dist,
      },
    });
    await db.gpsPoint.create({ data: { bikeId: p.bikeId, lat: p.lat, lng: p.lng, recordedAt: p.at } });
  }
  // Храним трек за 7 дней — для карточки велосипеда этого достаточно.
  await db.gpsPoint.deleteMany({ where: { recordedAt: { lt: addDays(today, -7) } } });
  return positions.length;
}
