/**
 * Демо-режим: пересоздаваемые данные, тестовый банк, код входа показывается на экране.
 * Включён локально и на демо-стенде (DEMO_RESET_ON_START=1). На боевом сервере выключен.
 */
export function isDemo(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.DEMO_RESET_ON_START === "1";
}
