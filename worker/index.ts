import "dotenv/config";
import { ensureCharges } from "../src/lib/billing";
import { runReminders } from "../src/lib/bot/reminders";
import { createBot } from "../src/lib/bot/handlers";
import { syncGps } from "../src/lib/gps";
import { db } from "../src/lib/db";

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
      console.error(`[${name}]`, e);
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, ms);
}

async function main() {
  const timers = [
    every("billing", 10 * 60_000, async () => {
      const n = await ensureCharges();
      if (n) log(`[billing] создано начислений: ${n}`);
    }),
    every("reminders", 5 * 60_000, async () => {
      const { sent } = await runReminders();
      if (sent) log(`[reminders] отправлено: ${sent}`);
    }),
    every("gps", 60_000, () => syncGps()),
  ];

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const bot = token ? createBot(token) : null;
  if (bot) {
    void bot.start({ onStart: (me) => log(`[bot] @${me.username} запущен`) });
  } else {
    log("[bot] TELEGRAM_BOT_TOKEN не задан — напоминания пишутся в журнал CRM (режим симуляции)");
  }

  const stop = async () => {
    timers.forEach(clearInterval);
    await bot?.stop();
    await db.$disconnect();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

void main();
