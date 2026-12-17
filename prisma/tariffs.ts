export const initialTariffs = {
  day: { code: "day", name: "День", price: 600, periodDays: 1, unitText: "в сутки", sortOrder: 3 },
  week: { code: "week", name: "Неделя", price: 4000, periodDays: 7, unitText: "в неделю", sortOrder: 1 },
  month: { code: "month", name: "Месяц", price: 14000, periodDays: 30, unitText: "в месяц", sortOrder: 2 },
} as const;
