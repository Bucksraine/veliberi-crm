import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "../src/lib/db";
import { isDemo, LEGACY_DEMO_PASSWORD } from "../src/lib/demo";
import { assertCrmDatabase, databaseFile } from "./operations";
import { initialTariffs } from "./tariffs";

async function main() {
  if (isDemo()) throw new Error("Для демонстрации используйте npm run db:seed:demo");
  assertCrmDatabase(databaseFile());
  if (process.argv.includes("--if-empty") && await db.user.count()) return;
  const login = process.env.ADMIN_LOGIN?.trim().toLowerCase() ?? "";
  const name = process.env.ADMIN_NAME?.trim() || "Администратор";
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!/^[a-z0-9._-]{3,64}$/.test(login)) throw new Error("Задайте ADMIN_LOGIN (3–64 символа: латиница, цифры, точка, дефис или подчёркивание)");
  if (password.length < 16 || Buffer.byteLength(password) > 72 || password === LEGACY_DEMO_PASSWORD) {
    throw new Error("Задайте собственный ADMIN_PASSWORD (не менее 16 символов и не более 72 байт)");
  }
  const passwordHash = await bcrypt.hash(password, 12);
  await db.$transaction(async (tx) => {
    await tx.user.create({ data: { login, name, passwordHash } });
    for (const tariff of Object.values(initialTariffs)) {
      await tx.tariff.upsert({ where: { code: tariff.code }, update: {}, create: tariff });
    }
  });
  console.log("Администратор создан, стартовые тарифы доступны");
}

main()
  .catch((error) => {
    if (error?.code === "P2002") console.error("Сотрудник с таким логином уже существует");
    else console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
