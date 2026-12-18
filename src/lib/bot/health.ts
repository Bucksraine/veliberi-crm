import { db } from "../db";

type State = "OFF" | "CONNECTING" | "RUNNING" | "ERROR";
const KEY = "telegram.worker";

export async function publishTelegramHealth(mode: string, state: State, lastDeliveryTick?: Date, lastPollAt?: Date) {
  const value = JSON.stringify({
    state, mode, at: new Date().toISOString(), lastDeliveryTick: lastDeliveryTick?.toISOString(), lastPollAt: lastPollAt?.toISOString(),
  });
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

export async function telegramHealth(now = new Date()) {
  const row = await db.setting.findUnique({ where: { key: KEY }, select: { value: true } });
  if (!row) return null;
  const value = JSON.parse(row.value) as { state: State; mode: string; at: string; lastDeliveryTick?: string; lastPollAt?: string };
  return {
    ...value, stale: now.getTime() - Date.parse(value.at) > 90_000,
    pollStale: !value.lastPollAt || now.getTime() - Date.parse(value.lastPollAt) > 120_000,
  };
}
