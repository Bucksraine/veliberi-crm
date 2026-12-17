import { once } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { databaseCommand, executeLocal, isolatedEnvironment, operatorPassword, stageTools, testerName, testerPhone } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-browser-"));
const env = isolatedEnvironment(join(directory, "crm.db"));
const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
let services: ChildProcess[] = [];
let output = "";
let origin: string;
let port: number;

async function start() {
  databaseCommand(env, "start-check");
  output = "";
  services = [
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)],
    ["--import", "tsx", "worker/index.ts"],
  ].map((args) => {
    const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.stderr?.on("data", (chunk) => { output += chunk; });
    return child;
  });
  for (let attempt = 0; attempt < 160; attempt++) {
    if (services.some((child) => child.exitCode !== null)) break;
    try {
      if ((await fetch(`${origin}/api/health`)).ok) return;
    } catch {
      // The service binds after its migration status has been checked.
    }
    await sleep(250);
  }
  throw new Error(`Локальная сборка не запустилась\n${output}`);
}

async function stop() {
  await Promise.all(services.map(async (child) => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }));
  services = [];
}

test.beforeAll(async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Не выделен локальный порт");
  port = address.port;
  origin = `http://127.0.0.1:${port}`;
  await new Promise<void>((complete, fail) => server.close((error) => error ? fail(error) : complete()));
  databaseCommand(env, "migrate");
  executeLocal([stageTools.tsx, "prisma/create-admin.ts"], env);
  await start();
});

test.afterAll(async () => {
  await stop();
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

async function login(page: Page) {
  await page.goto(`${origin}/login`);
  await page.getByLabel("Логин").fill("stage-operator");
  await page.getByLabel("Пароль").fill(operatorPassword);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Парк сегодня" })).toBeVisible();
}

// Use the public action reference emitted by this build, so the test does not send an unknown ID.
function actionReference(route: string, name: string) {
  const folder = join(".next", "static", "chunks", "app", route);
  for (const file of readdirSync(folder).filter((entry) => entry.endsWith(".js"))) {
    const code = readFileSync(join(folder, file), "utf8");
    const pattern = new RegExp(`createServerReference\\)\\("([a-f0-9]+)",[^;]{0,160},"${name}"\\)`);
    const id = code.match(pattern)?.[1];
    if (id) return id;
  }
  throw new Error(`В production-сборке не найдено действие ${name}`);
}

function postAction(request: APIRequestContext, path: string, id: string, args: unknown[]) {
  return request.post(`${origin}${path}`, {
    headers: { "next-action": id, "content-type": "text/plain;charset=UTF-8", origin },
    data: JSON.stringify(args),
    maxRedirects: 0,
  });
}

test("операторская CRM проходит полный сценарий, заблокированные запросы и перезапуск", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  expect((await request.get(`${origin}/api/search?q=stage`)).status()).toBe(401);
  expect((await request.get(`${origin}/api/sbp-qr`)).status()).toBe(401);
  expect((await request.get(`${origin}/api/contracts/1/docx`)).status()).toBe(401);
  expect((await request.get(`${origin}/bikes`, { maxRedirects: 0 })).status()).toBe(307);

  const addBike = actionReference("(crm)/bikes", "addBikeAction");
  await postAction(request, "/bikes", addBike, [{ code: "VB-998" }]);
  expect(await db.bike.count()).toBe(0);

  await login(page);
  await expect(page.getByText("GPS не подключён", { exact: true })).toBeVisible();
  await page.goto(`${origin}/bikes`);
  await page.getByRole("button", { name: "Добавить велосипед" }).click();
  await page.getByRole("dialog").getByLabel("Номер", { exact: true }).fill("VB-906");
  await page.getByRole("dialog").getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByRole("heading", { name: "VB-906" })).toBeVisible();
  await page.getByRole("link", { name: "Выдать", exact: true }).click();
  await page.getByLabel("ФИО клиента").fill(testerName);
  await page.getByLabel("Паспорт").fill("00 00 000001");
  await page.getByLabel("Телефон", { exact: true }).fill(testerPhone);
  await page.getByLabel(/Первый платёж/).uncheck();
  const downloadWaiter = page.waitForEvent("download");
  await page.getByRole("button", { name: "Сформировать договор · DOCX" }).click();
  const download = await downloadWaiter;
  expect(download.suggestedFilename()).toMatch(/\.docx$/);
  await expect(page.getByRole("status")).toContainText("Договор № 1 оформлен");
  const contract = await db.contract.findFirstOrThrow({ include: { client: true, charges: true } });
  const doc = await page.request.get(`${origin}/api/contracts/${contract.id}/docx`);
  expect(doc.status()).toBe(200);
  expect(doc.headers()["cache-control"]).toBe("private, no-store");
  expect((await doc.body()).subarray(0, 2).toString()).toBe("PK");

  const intent = await db.paymentIntent.create({ data: { clientId: contract.clientId, amount: 4000, method: "sbp" } });
  for (const route of ["/app", "/app/login", "/app/pay", `/app/checkout?id=${intent.id}`]) {
    expect((await page.request.get(`${origin}${route}`, { maxRedirects: 0 })).status()).toBe(404);
  }
  const demo = actionReference("app/login", "demoLoginAction");
  const code = actionReference("app/login", "sendCodeAction");
  const bank = actionReference("app/checkout", "confirmBankAction");
  expect((await postAction(page.request, "/app/login", demo, ["guest"])).status()).toBe(404);
  expect((await postAction(page.request, "/app/login", code, [testerPhone])).status()).toBe(404);
  expect((await postAction(page.request, "/app/checkout", bank, [intent.id, 0])).status()).toBe(404);
  // Next can dispatch actions independently of the visible route. Try the emitted IDs on a CRM page too.
  await postAction(page.request, "/bikes", demo, ["guest"]);
  await postAction(page.request, "/bikes", code, [testerPhone]);
  await postAction(page.request, "/bikes", bank, [intent.id, 0]);
  expect(await db.loginCode.count()).toBe(0);
  expect(await db.client.count()).toBe(1);
  expect(await db.payment.count()).toBe(0);
  expect((await db.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).status).toBe("PENDING");

  await page.goto(`${origin}/payments`);
  await page.getByRole("button", { name: "Отметить оплату" }).first().click();
  await page.getByLabel("Сумма, ₽").fill("1250");
  await page.getByRole("button", { name: "Принять оплату" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await db.payment.findFirstOrThrow()).amount).toBe(1250);
  await page.goto(`${origin}/bikes/VB-906`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Принять на склад" }).click();
  await expect(page.getByRole("status")).toContainText("принят на склад");
  await stop();
  await start();
  await page.reload();
  await expect(page.getByRole("heading", { name: "VB-906" })).toBeVisible();
  expect((await db.contract.findUniqueOrThrow({ where: { id: contract.id } })).status).toBe("CLOSED");
  expect((await db.payment.findFirstOrThrow()).amount).toBe(1250);
  expect(await db.gpsPoint.count()).toBe(0);
  expect(await db.user.count()).toBe(1);
  expect(output).not.toMatch(/\[autopay\]|\[gps\]/);
  const user = await db.user.findFirstOrThrow();
  await db.user.update({ where: { id: user.id }, data: { passwordHash: "revoked-test-credential" } });
  expect((await page.request.get(`${origin}/api/search?q=stage`)).status()).toBe(401);
  await page.goto(`${origin}/bikes`);
  await expect(page.getByRole("heading", { name: "Вход в CRM" })).toBeVisible();
  expect(errors).toEqual([]);
});
