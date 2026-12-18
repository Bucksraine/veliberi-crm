import "dotenv/config";
import { ensureCharges } from "../src/lib/billing";
import { runDelayedReturnPenalties } from "../src/lib/penalties";
import { runReminders } from "../src/lib/bot/reminders";
import { createBot } from "../src/lib/bot/handlers";
import { BOT_USERNAME, telegramPolicy } from "../src/lib/bot/config";
import { classifyTelegramError, deliverTelegram, telegramTransport } from "../src/lib/bot/delivery";
import { publishTelegramHealth } from "../src/lib/bot/health";
import { syncGps } from "../src/lib/gps";
import { runAutopay, syncAllLocks } from "../src/lib/payments";
import { checkGuards } from "../src/lib/rider";
import { db } from "../src/lib/db";
import { isDemo } from "../src/lib/demo";
import { configuredStarline, publishStarlineWorker, syncStarline } from "../src/lib/starline-sync";
import { assertCrmDatabase, assertDemoDatabase, assertRuntimeConfiguration, databaseFile } from "../prisma/operations";

// Фоновые задачи CRM: начисления, напоминания, GPS и Telegram-бот (long polling).
// Запускается вместе с сайтом (`npm run dev` / `npm start`) или отдельно: `npm run worker`.

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

function every(name: string, ms: number, fn: () => Promise<unknown>) {
  let running = false;
  const tick = async () => {
    if (running) return; // не накладываем запуски, если предыдущий ещё идёт
    running = true;
    try {
      await fn();
    } catch (e) {
      if (name.startsWith("telegram")) console.error(`[${name}]`, classifyTelegramError(e).reason);
      else console.error(`[${name}]`, e);
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, ms);
}

async function main() {
  assertRuntimeConfiguration();
  if (isDemo()) assertDemoDatabase(databaseFile());
  else assertCrmDatabase(databaseFile());
  const timers = [
    every("billing", 10 * 60_000, async () => {
      const n = await ensureCharges();
      if (n) log(`[billing] создано начислений: ${n}`);
      const penalties = await runDelayedReturnPenalties();
      if (penalties) log(`[billing] создано штрафов: ${penalties}`);
    }),
  ];
  const starline = process.env.STARLINE_POLL_APPROVED === "1" ? configuredStarline() : null;
  if (!isDemo()) timers.push(every("starline-health", 30_000, () => publishStarlineWorker(!!starline)));
  if (starline) timers.push(every("starline", 60_000, async () => {
    try { await syncStarline(starline); }
    catch { console.error("[starline] Не удалось сохранить статус синхронизации"); }
  }));
  if (isDemo()) {
    timers.push(every("gps", 60_000, async () => {
      await syncGps();
      // Блокировка по долгу проверяется по свежим координатам: только стоящий велосипед.
      await syncAllLocks();
      const alarms = await checkGuards();
      if (alarms) log(`[guard] тревог: ${alarms}`);
    }), every("autopay", 10 * 60_000, async () => {
      const n = await runAutopay();
      if (n) log(`[autopay] списано по картам: ${n}`);
    }));
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const policy = telegramPolicy();
  const bot = token && policy.mode !== "off" ? createBot(token, policy) : null;
  let state: "OFF" | "CONNECTING" | "RUNNING" | "ERROR" = bot ? "CONNECTING" : "OFF";
  let lastDeliveryTick: Date | undefined;
  let lastPollAt: Date | undefined;
  let stopping = false;
  timers.push(every("telegram-health", 20_000, () => publishTelegramHealth(policy.mode, state, lastDeliveryTick, lastPollAt)));
  if (bot && policy.mode !== "off") {
    bot.api.config.use(async (previous, method, payload, signal) => {
      const result = await previous(method, payload, signal);
      if (method === "getUpdates" && result.ok) lastPollAt = new Date();
      return result;
    });
    const send = telegramTransport(bot.api);
    timers.push(
      every("telegram-reminders", 5 * 60_000, async () => {
        if (state === "RUNNING") await runReminders(new Date(), policy);
      }),
      every("telegram-delivery", 2000, async () => {
        if (state !== "RUNNING") return;
        await deliverTelegram(policy, send);
        lastDeliveryTick = new Date();
      }),
    );
    let blocked = false;
    timers.push(every("telegram-connect", 30_000, async () => {
      if (stopping || blocked) return;
      state = "CONNECTING";
      try {
        await bot.init();
        if (stopping) return;
        if (bot.botInfo.username.toLowerCase() !== BOT_USERNAME || (await bot.api.getWebhookInfo()).url) {
          blocked = true;
          state = "ERROR";
          console.error("[bot] Проверка имени бота или webhook не пройдена");
          return;
        }
        if (stopping) return;
        await bot.start({
          allowed_updates: ["message", "callback_query"],
          timeout: 15,
          onStart: () => {
            state = "RUNNING";
            lastPollAt = new Date();
            void publishTelegramHealth(policy.mode, state, lastDeliveryTick, lastPollAt).catch(() => {});
            log("[bot] Подключено получение обновлений");
            void runReminders(new Date(), policy).catch((error) =>
              console.error("[telegram-reminders]", classifyTelegramError(error).reason));
          },
        });
        if (!stopping) state = "ERROR";
      } catch (error) {
        const failure = classifyTelegramError(error);
        blocked = ["API_401", "API_409", "CHAT_UNAVAILABLE"].includes(failure.reason);
        state = "ERROR";
        console.error("[bot] Не удалось получить обновления", failure.reason);
      }
    }));
  } else {
    log("[bot] Отправка Telegram отключена");
  }

  const stop = async () => {
    stopping = true;
    timers.forEach(clearInterval);
    await bot?.stop();
    await publishTelegramHealth(policy.mode, "OFF").catch(() => {});
    await db.$disconnect();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

void main();
