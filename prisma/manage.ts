import "dotenv/config";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assertCrmDatabase, assertDemoDatabase, assertRuntimeConfiguration, databaseFile, prismaCommand, snapshotDatabase } from "./operations";
import { isDemo } from "../src/lib/demo";

function baseline() {
  const directory = mkdtempSync(join(tmpdir(), "veliberi-baseline-"));
  const expected = join(directory, "expected.db");
  try {
    const schema = new DatabaseSync(expected);
    try {
      schema.exec(readFileSync("prisma/migrations/0_init/migration.sql", "utf8"));
    } finally {
      schema.close();
    }
    prismaCommand(["migrate", "diff", "--from-schema-datasource", "prisma/schema.prisma",
      "--to-url", `file:${expected.replaceAll("\\", "/")}`, "--exit-code"]);
    prismaCommand(["migrate", "resolve", "--applied", "0_init"]);
  } finally {
    rmSync(expected, { force: true });
    rmdirSync(directory);
  }
}

function main() {
  const [command, source, destination, extra] = process.argv.slice(2);
  const file = databaseFile();
  if (command === "backup" && source && !destination) {
    snapshotDatabase(file, source);
    return;
  }
  if (command === "restore" && source && destination && !extra) {
    snapshotDatabase(resolve(source), destination);
    return;
  }
  if (source) throw new Error("Неизвестные аргументы");

  if (command === "start-check") {
    assertRuntimeConfiguration();
    if (!existsSync(file)) throw new Error("База отсутствует. Сначала выполните npm run db:migrate");
    if (isDemo()) assertDemoDatabase(file);
    else assertCrmDatabase(file);
    prismaCommand(["migrate", "status"]);
    return;
  }
  if (command !== "migrate" && command !== "baseline") throw new Error("Неизвестная команда БД");
  if (!isDemo() && existsSync(file)) assertCrmDatabase(file);
  if (command === "migrate") {
    // Reserve a new SQLite file exclusively. Prisma's schema engine then applies the migration to it.
    if (!existsSync(file)) closeSync(openSync(file, "wx", 0o600));
    prismaCommand(["migrate", "deploy"]);
    return;
  }
  if (isDemo() || !existsSync(file)) throw new Error("Baseline предназначен для существующей рабочей SQLite");
  // Записываем baseline только после проверки совпадения схемы с исходным снимком.
  baseline();
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
