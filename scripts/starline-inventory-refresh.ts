import { db } from "../src/lib/db";
import { configuredStarline, syncStarline } from "../src/lib/starline-sync";

async function main() {
  if (!process.env.DATABASE_URL?.startsWith("file:")) throw new Error("Explicit SQLite URL required");
  const adapter = configuredStarline();
  if (!adapter) throw new Error("StarLine read mode unavailable");
  const result = await syncStarline(adapter);
  if (result !== "ok") throw new Error("StarLine inventory refresh incomplete");
  const [devices, bikes, linked] = await Promise.all([
    db.starlineDevice.count(), db.bike.count(), db.starlineDevice.count({ where: { bikeId: { not: null } } }),
  ]);
  console.log(JSON.stringify({ devices, bikes, linked }));
}
void main().catch(() => { console.error("Inventory refresh failed"); process.exitCode = 1; }).finally(() => db.$disconnect());
