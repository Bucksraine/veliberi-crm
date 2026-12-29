import { once } from "node:events";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { addDays, mskDateInput, startOfDay } from "../src/lib/dates";
import { databaseCommand, executeLocal, isolatedEnvironment, operatorPassword, stageTools, testerName, testerPhone } from "./local-runtime";

const directory = mkdtempSync(join(tmpdir(), "veliberi-browser-"));
const env = isolatedEnvironment(join(directory, "crm.db"));
env.CRM_MAP_PMTILES_PATH = process.env.PLAYWRIGHT_CRM_PMTILES_PATH ?? "";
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
      if ((await fetch(`${origin}/api/health`)).ok && output.includes("[bot]")) return;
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
  test.setTimeout(180_000);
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
  await expect(page.getByText("GPS StarLine", { exact: true })).toBeVisible();
  await expect(page.locator("#fleet-map").getByText(/автоопрос выключен/)).toBeVisible();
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
  await page.getByRole("button", { name: "Оформить аренду" }).click();
  await expect(page.getByRole("status")).toContainText("Договор № 000001");
  await page.getByRole("link", { name: "Предпросмотр договора" }).click();
  await expect(page.getByRole("article", { name: "Предпросмотр договора" })).toContainText("ПРЕДПРОСМОТР");
  const downloadWaiter = page.waitForEvent("download");
  await page.getByRole("link", { name: "Скачать черновик DOCX" }).click();
  const download = await downloadWaiter;
  expect(download.suggestedFilename()).toMatch(/\.docx$/);
  const contract = await db.contract.findFirstOrThrow({ include: { client: true, charges: true } });
  const documentUrl = `${origin}/api/contracts/${contract.id}/docx`;
  expect((await page.request.get(documentUrl)).status()).toBe(404);
  expect((await page.request.post(documentUrl, { headers: { origin } })).status()).toBe(409);
  const doc = await page.request.get(documentUrl + "?preview=1");
  expect(doc.status()).toBe(200);
  expect(doc.headers()["cache-control"]).toBe("private, no-store");
  expect((await doc.body()).subarray(0, 2).toString()).toBe("PK");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const pdfBytes = Buffer.from(await pdf.save());
  const invalid = await page.request.post(`${origin}/api/contracts/${contract.id}/signed`, {
    headers: { origin }, multipart: { files: { name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from("invalid file") } },
  });
  expect(invalid.status()).toBe(400);
  const pdfFile = { name: "synthetic.pdf", mimeType: "application/pdf", buffer: pdfBytes };
  await page.getByLabel("Один PDF или до 8 фотографий страниц").setInputFiles(pdfFile);
  await page.getByRole("button", { name: "Загрузить экземпляр" }).click();
  await expect(page.getByRole("status")).toContainText("Подписанный экземпляр сохранён");
  const history = page.getByRole("region", { name: "История документов" });
  const savedLink = await history.getByRole("link", { name: /Скачать Подписанный/ }).getAttribute("href");
  expect((await request.get(origin + savedLink)).status()).toBe(401);
  expect(await (await page.request.get(origin + savedLink)).body()).toEqual(pdfBytes);
  const picture = await sharp({ create: { width: 16, height: 24, channels: 3, background: "white" } }).png().toBuffer();
  await page.getByLabel("Один PDF или до 8 фотографий страниц").setInputFiles(["01.png", "02.png"].map((name) => ({
    name, mimeType: "image/png", buffer: picture,
  })));
  await page.getByRole("button", { name: "Загрузить экземпляр" }).click();
  await expect(history.getByText("Подписанный экземпляр · версия 2")).toBeVisible();
  await expect(history.getByRole("link", { name: /Скачать Страница/ })).toHaveCount(2);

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
  const paymentPost = page.waitForRequest((req) => req.method() === "POST" && !!req.headers()["next-action"]);
  await page.getByRole("button", { name: "Принять оплату" }).click();
  const sent = await paymentPost;
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await db.payment.findFirstOrThrow()).amount).toBe(1250);
  const repeated = await page.request.post(sent.url(), {
    headers: { "content-type": sent.headers()["content-type"], "next-action": sent.headers()["next-action"], origin },
    data: sent.postData()!,
  });
  expect(repeated.ok()).toBe(true);
  expect(await db.payment.count()).toBe(1);
  expect(await db.paymentOperation.count()).toBe(1);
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

  const today = startOfDay(new Date());
  const examples = [
    { bike: "VB-914", number: "БУМ-914", label: "Первый", debt: 0, advance: false },
    { bike: "VB-915", number: "БУМ-915", label: "Второй", debt: 2000, advance: false },
    { bike: "VB-916", number: "БУМ-916", label: "Третий", debt: 0, advance: true },
  ];
  await db.bike.createMany({ data: examples.map(({ bike }) => ({ code: bike, lat: 55.6, lng: 37.5 })) });
  const extra = await db.bike.create({ data: { code: "VB-917", lat: 55.6, lng: 37.5 } });
  const openImport = async () => {
    await page.goto(`${origin}/contracts`);
    await page.getByRole("link", { name: "Перенести аренду", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Перенос аренды" })).toBeVisible();
  };
  for (const [index, example] of examples.entries()) {
    await openImport();
    const bike = await db.bike.findUniqueOrThrow({ where: { code: example.bike } });
    const name = `Тестовый Перенос ${example.label}`;
    await page.getByLabel("ФИО клиента").fill(name);
    await page.getByLabel("Паспорт").fill(`00 00 00001${index}`);
    await page.getByLabel("Телефон", { exact: true }).fill("+7 000 000-00-02");
    await page.getByLabel("Номер бумажного договора").fill(example.number);
    await page.getByLabel("Велосипед", { exact: true }).selectOption(String(bike.id));
    await page.getByLabel("Фактическое начало аренды").fill(mskDateInput(addDays(today, -30)));
    await page.getByLabel("Дата следующего начисления").fill(mskDateInput(addDays(today, 9)));
    if (example.advance) {
      await page.getByLabel("Оплачено с", { exact: true }).fill(mskDateInput(addDays(today, -5)));
      await page.getByLabel("Оплачено по, включительно").fill(mskDateInput(addDays(today, 8)));
      await page.getByLabel("Расчётный период, дней").fill("14");
    }
    if (example.debt) await page.getByLabel("Текущая задолженность, ₽").fill(String(example.debt));
    await page.getByRole("button", { name: "Перенести аренду", exact: true }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByText("Бумажный договор", { exact: true })).toBeVisible();
    const imported = await db.rentalImport.findFirstOrThrow({ where: { sourceNumber: example.number }, include: { contract: { include: { payments: true, charges: true } } } });
    expect(imported.contract.payments).toHaveLength(0);
    expect(imported.contract.charges).toHaveLength(example.debt ? 1 : 0);
    expect(imported.openingDebt).toBe(example.debt);
    expect(imported.contract.periodDays).toBe(example.advance ? 14 : 7);
    if (example.advance) expect(mskDateInput(imported.paidThrough!)).toBe(mskDateInput(addDays(today, 8)));
    expect((await page.request.get(`${origin}/api/contracts/${imported.contractId}/docx`)).status()).toBe(404);
    if (index === 0) {
      expect((await page.request.post(`${origin}/api/contracts/${imported.contractId}/signed`, {
        headers: { origin }, multipart: { files: pdfFile },
      })).status()).toBe(201);
      expect(await db.contractDocument.count({ where: { contractId: imported.contractId, kind: "SIGNED" } })).toBe(1);
      expect((await page.request.get(origin + savedLink!.replace(`/${contract.id}/files/`, `/${imported.contractId}/files/`))).status()).toBe(404);
      expect(await db.payment.count({ where: { contractId: imported.contractId } })).toBe(0);
    }
    if (example.debt) {
      await page.getByRole("button", { name: "Отметить оплату" }).click();
      await page.getByRole("button", { name: "Принять оплату" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect((await db.payment.findFirstOrThrow({ where: { contractId: imported.contractId } })).amount).toBe(2000);
    }
  }
  await openImport();
  expect(await page.locator("#bikeId option", { hasText: "VB-915" }).count()).toBe(0);
  await page.getByLabel("ФИО клиента").fill("Тестовый Повтор");
  await page.getByLabel("Паспорт").fill("00 00 000019");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 000 000-00-02");
  await page.getByLabel("Велосипед", { exact: true }).selectOption(String(extra.id));
  await page.getByLabel("Фактическое начало аренды").fill(mskDateInput(addDays(today, -30)));
  await page.getByLabel("Дата следующего начисления").fill(mskDateInput(addDays(today, 9)));
  await page.getByLabel("Номер бумажного договора").fill("бум-915");
  await page.getByRole("button", { name: "Перенести аренду", exact: true }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Эта аренда уже перенесена");
  expect(await db.rentalImport.count()).toBe(3);

  const clientForBot = await db.client.findFirstOrThrow({ where: { fullName: "Тестовый Перенос Первый" } });
  await page.goto(`${origin}/clients/${clientForBot.id}`);
  const telegramPanel = page.getByRole("region", { name: "Telegram-бот" });
  await telegramPanel.getByRole("button", { name: "Создать ссылку" }).click();
  await expect(telegramPanel.getByLabel("Персональная ссылка")).toHaveValue(/^https:\/\/t\.me\/veliberi_rent_bot\?start=[\w-]{43}$/);
  expect((await db.telegramLink.findFirstOrThrow({ where: { clientId: clientForBot.id } })).revokedAt).toBeNull();
  await telegramPanel.getByRole("button", { name: "Отозвать ссылку" }).click();
  await expect(telegramPanel.getByText("Ссылка отозвана", { exact: true })).toBeVisible();
  expect((await db.telegramLink.findFirstOrThrow({ where: { clientId: clientForBot.id } })).revokedAt).toBeTruthy();

  const penaltyContract = await db.contract.findFirstOrThrow({ where: { clientId: clientForBot.id } });
  await page.goto(`${origin}/contracts/${penaltyContract.id}`);
  const penalties = page.getByRole("region", { name: "Штрафы по договору" });
  await penalties.getByRole("button", { name: "Начислить штраф" }).click();
  await page.getByLabel("Вид штрафа").selectOption("TAMPERING");
  await page.getByLabel("Основание начисления").fill("Синтетический акт 041");
  await page.getByRole("dialog").getByRole("button", { name: "Подтвердить" }).click();
  await expect(penalties.getByText(/Вскрытие или изменение конструкции · 5.000/)).toBeVisible();
  await penalties.getByRole("button", { name: "Отметить оплату" }).click();
  await page.getByLabel("Сумма, ₽").fill("300");
  await page.getByRole("button", { name: "Принять оплату" }).click();
  await expect(penalties.getByText(/Остаток 4.700/)).toBeVisible();
  await penalties.getByRole("button", { name: "Уменьшить штраф" }).click();
  await page.getByLabel("Новая сумма штрафа, ₽").fill("300");
  await page.getByLabel("Основание корректировки").fill("Синтетическая сверка");
  await page.getByRole("dialog").getByRole("button", { name: "Подтвердить" }).click();
  await penalties.getByText("История корректировок", { exact: true }).click();
  await expect(penalties.getByText(/Синтетическая сверка/)).toBeVisible();
  expect(await db.penaltyCorrection.count()).toBe(1);
  expect((await db.payment.findFirstOrThrow({ where: { contractId: penaltyContract.id } })).amount).toBe(300);
  await stop();
  await start();
  await page.reload();
  await expect(penalties.getByText("История корректировок", { exact: true })).toBeVisible();
  expect(await db.penalty.count()).toBe(1);
  expect(await db.penaltyCorrection.count()).toBe(1);

  const fleetNames = ["Синтетический трекер 051", "Синтетический трекер 052"];
  await db.starlineDevice.createMany({ data: fleetNames.map((alias, index) => ({
    externalId: "90000520" + index, alias, typeCode: 139, lastSeenAt: new Date(), connection: "OFFLINE",
    ...(index === 0 ? { lat: 55.74, lng: 37.61, fixAt: new Date(Date.now() - 3_600_000), speedKmh: 0, accuracyM: 30 } : {}),
  })) });
  const existingBike = await db.bike.findUniqueOrThrow({ where: { code: "VB-916" } });
  const contractCount = await db.contract.count();
  await page.goto(`${origin}/bikes`);
  await page.getByRole("button", { name: "Импорт StarLine", exact: true }).click();
  const fleetDialog = page.getByRole("dialog", { name: "Предпросмотр импорта StarLine" });
  await fleetDialog.getByRole("checkbox", { name: "Выбрать все" }).check();
  await fleetDialog.getByLabel("Действие · " + fleetNames[0]).selectOption("create");
  await fleetDialog.getByLabel("Внутренний номер · " + fleetNames[0]).fill("VB-941");
  await fleetDialog.getByLabel("Действие · " + fleetNames[1]).selectOption("existing");
  await fleetDialog.getByLabel("Велосипед · " + fleetNames[1]).selectOption(String(existingBike.id));
  await fleetDialog.getByRole("button", { name: "Импортировать · 2" }).click();
  await expect(fleetDialog).toBeHidden();
  await expect(page.getByText("VB-941", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Требуют сверки · 1" })).toBeVisible();
  expect(await db.contract.count()).toBe(contractCount);
  const importedBike = await db.bike.findUniqueOrThrow({ where: { code: "VB-941" } });
  expect(importedBike.lat).toBeNull();
  expect(importedBike.gpsUpdatedAt).toBeNull();
  expect(importedBike.status).toBe("REVIEW");
  await page.goto(origin + "/bikes/VB-941");
  await expect(page.getByRole("link", { name: "Выдать", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Подтвердить склад" })).toBeVisible();
  await page.goto(origin + "/contracts/new?bike=VB-941");
  await expect(page.getByRole("option", { name: /VB-941/ })).toHaveCount(0);
  expect((await db.starlineDevice.findUniqueOrThrow({ where: { bikeId: existingBike.id } })).alias).toBe(fleetNames[1]);
  await openImport();
  await page.getByLabel("ФИО клиента").fill("Тестовый Импорт Старлайн");
  await page.getByLabel("Паспорт").fill("00 00 000052");
  await page.getByLabel("Телефон", { exact: true }).fill("+7 000 000-00-52");
  await page.getByLabel("Велосипед", { exact: true }).selectOption(String(importedBike.id));
  await page.getByLabel("Номер бумажного договора").fill("БУМ-STARLINE");
  await page.getByLabel("Фактическое начало аренды").fill(mskDateInput(addDays(today, -10)));
  await page.getByLabel("Дата следующего начисления").fill(mskDateInput(addDays(today, 9)));
  await page.getByRole("button", { name: "Перенести аренду", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Тестовый Импорт Старлайн" })).toBeVisible();
  await stop();
  await start();
  await page.goto(`${origin}/bikes/VB-941`);
  await expect(page.getByRole("region", { name: "GPS StarLine" })).toContainText(fleetNames[0]);
  await expect(page.getByRole("region", { name: "GPS StarLine" })).toContainText("StarLine не на связи");
  await expect(page.getByText("В аренде", { exact: true })).toBeVisible();
  const mappedContract = await db.contract.findFirstOrThrow({ where: { bikeId: importedBike.id, status: "ACTIVE" } });
  await page.goto(`${origin}/contracts/${mappedContract.id}`);
  const mappedPenalties = page.getByRole("region", { name: "Штрафы по договору" });
  await mappedPenalties.getByRole("button", { name: "Начислить штраф" }).click();
  await page.getByLabel("Вид штрафа").selectOption("NO_NOTICE");
  await page.getByLabel("Основание начисления").fill("Синтетическая сверка карты 054");
  await page.getByRole("dialog").getByRole("button", { name: "Подтвердить" }).click();
  await expect(mappedPenalties.getByText(/Нет уведомления за три дня/)).toBeVisible();
  await page.goto(`${origin}/bikes/VB-941`);
  await page.getByRole("link", { name: "Открыть на карте парка" }).click();
  const liveMap = page.locator("#fleet-map");
  await expect(liveMap.locator("[data-ready=true]")).toBeVisible();
  await expect(liveMap.getByText(/Последняя известная позиция.*устарела/)).toBeVisible();
  await expect(liveMap.getByText("0 км/ч при фиксации")).toBeVisible();
  await expect(liveMap.getByRole("link", { name: "Тестовый Импорт Старлайн" })).toBeVisible();
  await expect(liveMap.getByRole("link", { name: /БУМ-STARLINE/ })).toBeVisible();
  if (env.CRM_MAP_PMTILES_PATH) {
    await expect(liveMap.locator(".live-map-basemap canvas.leaflet-tile-loaded").first()).toBeVisible();
    await expect(liveMap.locator(".leaflet-control-attribution").getByRole("link", { name: "OpenStreetMap" })).toBeVisible();
    await expect(liveMap.locator(".leaflet-attribution-flag")).toHaveCount(0);
  }
  await liveMap.getByRole("link", { name: "К оплате 500 ₽" }).click();
  await expect(page.getByRole("link", { name: /Начисления выбранного договора/ })).toBeVisible();
  await page.getByRole("button", { name: "Отметить оплату" }).first().click();
  await page.getByLabel("Сумма, ₽").fill("200");
  await page.getByRole("button", { name: "Принять оплату" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(`${origin}/?bike=VB-941`);
  await expect(liveMap.getByRole("link", { name: "К оплате 300 ₽" })).toBeVisible();
  await page.goto(`${origin}/bikes/VB-941`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Принять на склад" }).click();
  await expect(page.getByRole("link", { name: "Выдать", exact: true })).toBeVisible();
  await page.goto(`${origin}/bikes?f=debt`);
  await expect(page.getByText("VB-941", { exact: true })).toHaveCount(0);
  await page.goto(origin);
  await expect(page.getByRole("region", { name: "Требуют внимания" }).getByRole("link", { name: /Тестовый Импорт Старлайн/ }))
    .toHaveAttribute("href", `/contracts/${mappedContract.id}`);
  expect(await db.starlineBindingEvent.count()).toBe(2);

  const user = await db.user.findFirstOrThrow();
  await db.user.update({ where: { id: user.id }, data: { passwordHash: "revoked-test-credential" } });
  expect((await page.request.get(`${origin}/api/search?q=stage`)).status()).toBe(401);
  await page.goto(`${origin}/bikes`);
  await expect(page.getByRole("heading", { name: "Вход в CRM" })).toBeVisible();
  expect(errors).toEqual([]);
});
