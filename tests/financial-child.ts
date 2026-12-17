import { db } from "../src/lib/db";
import { ensureCharges, recordPayment } from "../src/lib/billing";

async function main() {
  const [operation, date, chargeId, requestId, amount] = process.argv.slice(2);
  const now = new Date(date);
  if (operation === "charge") return ensureCharges(now);
  if (operation === "pay") return recordPayment(Number(chargeId), Number(amount), "transfer", "Дежурный", now, { requestId, actorId: 1 });
  throw new Error("Неизвестный тестовый сценарий");
}

main().then((result) => console.log(JSON.stringify(result))).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
