import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEMO_DATABASE_MARKER, DEMO_DATABASE_URL, isDemo } from "../src/lib/demo";

export function databaseFile(): string {
  const url = process.env.DATABASE_URL;
  const mode = process.env.VELIBERI_MODE ?? "crm";
  if (mode === "demo") {
    if (!isDemo()) throw new Error(`Демо использует только DATABASE_URL=${DEMO_DATABASE_URL}`);
    const file = resolve("prisma", "velibery-demo.db");
    if (existsSync(file)) {
      const entry = lstatSync(file);
      if (!entry.isFile() || entry.nlink !== 1) throw new Error("Демо требует отдельный SQLite-файл без ссылок");
    }
    return file;
  }
  if (mode !== "crm") throw new Error("VELIBERI_MODE должен быть crm или demo");
  const file = url?.startsWith("file:") ? url.slice(5) : "";
  if (!isAbsolute(file) || /[?#%]/.test(file) || basename(file).toLowerCase() === "velibery-demo.db") {
    throw new Error("Для CRM нужен абсолютный путь SQLite в DATABASE_URL (file:/путь/к/базе.db)");
  }
  return resolve(file);
}

export function assertRuntimeConfiguration() {
  databaseFile();
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32 || secret.startsWith("change-me-")) {
    throw new Error("Задайте собственный SESSION_SECRET длиной не менее 32 символов");
  }
  if (process.env.DEMO_RESET_ON_START === "1") {
    throw new Error("Удалите DEMO_RESET_ON_START из окружения");
  }
}

export function assertCrmDatabase(file: string) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const hasTable = (name: string) => sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name);
    if (
      (hasTable("Setting") && sqlite.prepare('SELECT 1 FROM "Setting" WHERE key = ?').get(DEMO_DATABASE_MARKER)) ||
      (hasTable("PaymentCard") && sqlite.prepare('SELECT 1 FROM "PaymentCard" WHERE token GLOB ?').get("demo_*")) ||
      (hasTable("Client") && sqlite.prepare('SELECT 1 FROM "Client" WHERE telegramChatId GLOB ?').get("demo:*"))
    ) {
      throw new Error("Обнаружены признаки демо-базы. Используйте отдельную базу CRM");
    }
  } finally {
    sqlite.close();
  }
}

export function assertDemoDatabase(file: string) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    if (!sqlite.prepare('SELECT 1 FROM "Setting" WHERE key = ? AND value = ?').get(DEMO_DATABASE_MARKER, "1")) {
      throw new Error("Демо-база не инициализирована. Выполните npm run db:seed:demo");
    }
  } finally {
    sqlite.close();
  }
}

export function prismaCommand(args: string[]) {
  const result = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Команда Prisma завершилась с ошибкой");
}

function assertIntegrity(file: string) {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = sqlite.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok" || sqlite.prepare("PRAGMA foreign_key_check").get()) {
      throw new Error("Проверка целостности SQLite не пройдена");
    }
    if (!sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'Contract'").get()) {
      throw new Error("Файл не содержит схему CRM");
    }
  } finally {
    sqlite.close();
  }
}

// Снимок строит SQLite, поэтому он включает подтверждённые записи из WAL.
// Готовый файл публикуется атомарно, с отказом при существующем назначении.
export function snapshotDatabase(source: string, destination: string) {
  const target = resolve(destination);
  if (existsSync(target)) throw new Error("Файл назначения уже существует");
  const sqlite = new DatabaseSync(source, { readOnly: true });
  let temporaryDirectory: string | undefined;
  try {
    temporaryDirectory = mkdtempSync(join(dirname(target), ".veliberi-snapshot-"));
    const temporaryFile = join(temporaryDirectory, "snapshot.db");
    closeSync(openSync(temporaryFile, "wx", 0o600));
    sqlite.exec("PRAGMA busy_timeout = 5000");
    sqlite.prepare("VACUUM INTO ?").run(temporaryFile);
    assertIntegrity(temporaryFile);
    const descriptor = openSync(temporaryFile, "r+");
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    linkSync(temporaryFile, target);
  } finally {
    sqlite.close();
    if (temporaryDirectory) {
      // VACUUM INTO may leave a partial file after an interrupted write.
      rmSync(join(temporaryDirectory, "snapshot.db"), { force: true });
      rmdirSync(temporaryDirectory);
    }
  }
}
