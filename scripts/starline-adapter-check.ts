import { StarlineError } from "../src/lib/starline-api";
import { db } from "../src/lib/db";
import { configuredStarline } from "../src/lib/starline-sync";

async function main() {
  if (!process.env.DATABASE_URL?.startsWith("file:")) throw new StarlineError("FORMAT");
  const adapter = configuredStarline();
  if (!adapter) throw new StarlineError("INTERACTION");
  const result = await adapter.list();
  const first = result.devices.find((reading) => reading.connection === "ONLINE") ?? result.devices[0];
  const detail = first ? (await adapter.detail(first.externalId, result.accountId)).device : null;
  console.log(JSON.stringify({
    outcome: "READ_CONFIRMED", devices: result.devices.length,
    unique: new Set(result.devices.map((device) => device.externalId)).size,
    coordinates: result.devices.filter((device) => device.position).length,
    online: result.devices.filter((device) => device.connection === "ONLINE").length,
    offline: result.devices.filter((device) => device.connection === "OFFLINE").length,
    detailRead: !!detail, detailCoordinates: !!detail?.position,
  }));
}
void main().catch((error) => {
  console.error(JSON.stringify({ outcome: "READ_FAILED", reason: error instanceof StarlineError ? error.code : "FORMAT" }));
  process.exitCode = 1;
}).finally(() => db.$disconnect());
