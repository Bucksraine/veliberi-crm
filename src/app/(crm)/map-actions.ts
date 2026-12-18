"use server";

import { requireSession } from "@/lib/auth";
import { RouteError, starlineRoute } from "@/lib/starline-routes";
import { StarlineError } from "@/lib/starline-api";

export async function loadFleetRoute(code: string, from: string, to: string) {
  await requireSession();
  const format = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  if (typeof code !== "string" || code.length > 32 || !format.test(from) || !format.test(to)) {
    return { error: "Укажите даты и время по Москве" };
  }
  try {
    const route = await starlineRoute(code, Date.parse(from + ":00+03:00") / 1000, Date.parse(to + ":00+03:00") / 1000);
    return { route };
  } catch (error) {
    if (error instanceof RouteError) return { error: error.message };
    if (error instanceof StarlineError) {
      if (error.code === "LIMIT") return { error: error.retryAt ? "Запросы ограничены до " + new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short",
      }).format(error.retryAt) + " (МСК)" : "Лимит StarLine. Попробуйте позже" };
      if (error.code === "INTERACTION" || error.code === "UNAUTHORIZED") return { error: "Требуется вход в StarLine (возможны SMS или CAPTCHA)" };
      if (error.code === "ACCESS" || error.code === "ACCOUNT") return { error: "StarLine не предоставил доступ к маршруту" };
    }
    return { error: "Маршрут недоступен. Последняя позиция сохранена" };
  }
}
