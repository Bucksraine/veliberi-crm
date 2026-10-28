import { db } from "./db";
import { addDays, startOfDay } from "./dates";
import { clampToMap, distanceKm } from "./geo";

/**
 * Источник GPS-данных. Сейчас — демо-провайдер: двигает арендованные велосипеды
 * по району, как будто трекеры шлют координаты. Для подключения настоящего GPS SmartLink
 * реализуйте `fetchPositions()` через их API и верните `GPS_PROVIDER.demo = false`.
 */
export const GPS_PROVIDER = { name: "GPS SmartLink", demo: true };

type Position = { bikeId: number; lat: number; lng: number; battery: number; at: Date };

async function fetchPositions(now: Date): Promise<Position[]> {
  const bikes = await db.bike.findMany({ where: { status: "RENTED" } });
  return bikes.map((b) => {
    // Случайное блуждание до ~250 м за тик, с лёгким «дрейфом», чтобы маршрут не дрожал на месте.
    const step = 0.0022;
    const angle = ((b.id * 37 + now.getMinutes() * 7) % 360) * (Math.PI / 180) + (Math.random() - 0.5) * 1.6;
    const next = clampToMap(b.lat + Math.sin(angle) * step * Math.random(), b.lng + Math.cos(angle) * step * 1.7 * Math.random());
    const battery = b.battery <= 12 ? 96 : Math.max(5, b.battery - (Math.random() < 0.5 ? 1 : 0));
    return { bikeId: b.id, lat: next.lat, lng: next.lng, battery, at: now };
  });
}

export async function syncGps(now = new Date()) {
  const positions = await fetchPositions(now);
  const today = startOfDay(now);
  for (const p of positions) {
    const bike = await db.bike.findUniqueOrThrow({ where: { id: p.bikeId } });
    const dist = distanceKm(bike.lat, bike.lng, p.lat, p.lng);
    const sameDay = bike.gpsUpdatedAt >= today;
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
