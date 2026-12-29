import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

export const operatorPassword = "local-stage01-operator-only";
export const testerPhone = "+7 000 000-00-01";
export const testerName = "Тестовый Арендатор Первый";
export const stageTools = {
  tsx: resolve("node_modules/tsx/dist/cli.mjs"),
  prisma: resolve("node_modules/prisma/build/index.js"),
};

export function isolatedEnvironment(file: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "production",
    VELIBERI_MODE: "crm",
    CRM_REDUCED_RELEASE: "0",
    VELIBERI_BIND_HOST: "127.0.0.1",
    DATABASE_URL: `file:${file.replaceAll("\\", "/")}`,
    SESSION_SECRET: randomBytes(32).toString("base64url"),
    ADMIN_LOGIN: "stage-operator",
    ADMIN_NAME: "Тестовый оператор",
    ADMIN_PASSWORD: operatorPassword,
    DEMO_RESET_ON_START: "0",
    TELEGRAM_BOT_TOKEN: "",
    TELEGRAM_MODE: "off",
    TELEGRAM_TEST_CHAT_ID: "",
    TELEGRAM_ALLOWED_CHAT_IDS: "",
    TELEGRAM_ALLOW_ALL: "0",
    TELEGRAM_SBP_APPROVED: "0",
    TELEGRAM_BOT_USERNAME: "",
    TELEGRAM_ADMIN_CHAT_ID: "",
    STARLINE_MODE: "off",
    STARLINE_POLL_APPROVED: "0",
    CRM_MAP_TILE_PATH: "",
    CRM_MAP_PMTILES_PATH: "",
    STARLINE_USER_TOKEN: "",
    STARLINE_APP_ID: "",
    STARLINE_APP_SECRET: "",
    STARLINE_LOGIN: "",
    STARLINE_PASSWORD_SHA1: "",
    NEXT_TELEMETRY_DISABLED: "1",
    CHECKPOINT_DISABLE: "1",
  };
}

export function executeLocal(args: string[], env: NodeJS.ProcessEnv, success = true) {
  const result = spawnSync(process.execPath, args, { env, encoding: "utf8", timeout: 45_000 });
  if (result.error) throw result.error;
  if ((result.status === 0) !== success) throw new Error(`${args.slice(1).join(" ")}: ${result.stdout}\n${result.stderr}`);
  return `${result.stdout}\n${result.stderr}`;
}

export function databaseCommand(env: NodeJS.ProcessEnv, command: string, args: string[] = [], success = true) {
  return executeLocal([stageTools.tsx, "prisma/manage.ts", command, ...args], env, success);
}
