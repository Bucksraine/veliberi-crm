export type FleetPosition = { lat: number; lng: number; at: number; speed: number | null; accuracy: number | null; stale: boolean };
export type FleetMapBike = {
  code: string; label: string; kind: "rent" | "stock" | "debt"; gps: string; connection: string;
  position: FleetPosition | null; hasHistory: boolean; client?: { id: number; name: string };
  contract?: { id: number; label: string }; debt: number;
};

export const FLEET_COLORS = { rent: "#2FA24A", stock: "#6B746C", debt: "#C4321F" };

export function clusterProjected<T>(points: { x: number; y: number; item: T }[], radius = 52) {
  const cells = new Map<string, { x: number; y: number; items: T[] }[]>();
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const { x, y, item } of points) {
    const column = Math.floor(x / radius);
    const row = Math.floor(y / radius);
    let match: (typeof groups)[number] | undefined;
    let distance = radius * radius;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const group of cells.get((column + dx) + ":" + (row + dy)) ?? []) {
        const squared = (x - group.x) ** 2 + (y - group.y) ** 2;
        if (squared <= distance) { match = group; distance = squared; }
      }
    }
    if (match) match.items.push(item);
    else {
      const group = { x, y, items: [item] };
      const key = column + ":" + row;
      const cell = cells.get(key);
      if (cell) cell.push(group);
      else cells.set(key, [group]);
      groups.push(group);
    }
  }
  return groups;
}
