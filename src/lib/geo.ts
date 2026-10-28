// Подложка карты (public/map.svg, 1200×700) — стилизованный район Коньково/Беляево.
// Привязка к координатам откалибрована по станциям метро на подложке; проекция линейная,
// для такого масштаба (≈8 × 7 км) погрешность незаметна.
export const MAP_W = 1200;
export const MAP_H = 700;

export const MAP_BOUNDS = {
  north: 55.6708,
  south: 55.6097,
  west: 37.4437,
  east: 37.5764,
};

/** Склад Велибери, ул. Академика Волгина, 21. */
export const WAREHOUSE = { lat: 55.6387, lng: 37.5056, address: "Ак. Волгина, 21" };

export function project(lat: number, lng: number): { x: number; y: number } {
  const x = ((lng - MAP_BOUNDS.west) / (MAP_BOUNDS.east - MAP_BOUNDS.west)) * MAP_W;
  const y = ((MAP_BOUNDS.north - lat) / (MAP_BOUNDS.north - MAP_BOUNDS.south)) * MAP_H;
  return { x, y };
}

/** Позиция в процентах от подложки — для абсолютного позиционирования пинов. */
export function projectPct(lat: number, lng: number): { left: number; top: number } {
  const { x, y } = project(lat, lng);
  return { left: (x / MAP_W) * 100, top: (y / MAP_H) * 100 };
}

export function clampToMap(lat: number, lng: number, marginPct = 0.06): { lat: number; lng: number } {
  const dLat = (MAP_BOUNDS.north - MAP_BOUNDS.south) * marginPct;
  const dLng = (MAP_BOUNDS.east - MAP_BOUNDS.west) * marginPct;
  return {
    lat: Math.min(MAP_BOUNDS.north - dLat, Math.max(MAP_BOUNDS.south + dLat, lat)),
    lng: Math.min(MAP_BOUNDS.east - dLng, Math.max(MAP_BOUNDS.west + dLng, lng)),
  };
}

/** Расстояние в км (haversine). */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
