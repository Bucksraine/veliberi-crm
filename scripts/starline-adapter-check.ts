import { StarlineAdapter, StarlineError, starlineCredentials } from "../src/lib/starline-api";

async function main() {
  const credentials = starlineCredentials({ ...process.env, STARLINE_MODE: "read", VELIBERI_MODE: "crm" });
  if (!credentials) throw new StarlineError("INTERACTION");
  let requests = 0;
  const adapter = new StarlineAdapter(credentials, {
    beforeRequest: async () => { if (++requests > 8) throw new StarlineError("LIMIT"); },
  });
  const result = await adapter.list();
  const first = result.devices.find((reading) => reading.connection === "ONLINE") ?? result.devices[0];
  const detail = first ? (await adapter.detail(first.externalId, result.accountId)).device : null;
  console.log(JSON.stringify({
    outcome: "READ_CONFIRMED", requests, devices: result.devices.length,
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
});
