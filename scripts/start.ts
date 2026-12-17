import "dotenv/config";
import concurrently from "concurrently";

const address = process.env.VELIBERI_BIND_HOST ?? "127.0.0.1";
if (address !== "127.0.0.1" && address !== "0.0.0.0") {
  throw new Error("VELIBERI_BIND_HOST должен быть 127.0.0.1 или 0.0.0.0");
}

const { result } = concurrently([
  { command: `next start --hostname ${address}`, name: "web", prefixColor: "green" },
  { command: "tsx worker/index.ts", name: "worker", prefixColor: "cyan" },
], { killOthersOn: ["failure", "success"], successCondition: "all" });

void result.catch(() => { process.exitCode = 1; });
