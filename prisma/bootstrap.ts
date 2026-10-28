import "dotenv/config";
import { execSync } from "node:child_process";
import { db } from "../src/lib/db";

// Запуск на сервере (Render): схема БД → демо-данные, если база пустая
// или включён DEMO_RESET_ON_START=1 (каждый перезапуск — свежее демо «на сегодня»).

async function main() {
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
  const empty = (await db.user.count()) === 0;
  if (empty || process.env.DEMO_RESET_ON_START === "1") {
    console.log(empty ? "База пустая — заполняю демо-данными" : "DEMO_RESET_ON_START=1 — пересоздаю демо-данные");
    await db.$disconnect();
    execSync("npx tsx prisma/seed.ts", { stdio: "inherit" });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
