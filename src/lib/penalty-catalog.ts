export const MANUAL_PENALTIES = {
  NO_NOTICE: { label: "Нет уведомления за три дня", amount: 500, clause: "4.1.10" },
  NO_CONTRACT: { label: "Сдача велосипеда без договора", amount: 500, clause: "4.1.11" },
  TAMPERING: { label: "Вскрытие или изменение конструкции", amount: 5000, clause: "3.9" },
  SALE_OR_SUBLEASE: { label: "Продажа или субаренда", amount: 20000, clause: "7.2" },
} as const;

export type ManualPenaltyCode = keyof typeof MANUAL_PENALTIES;
export const DELAYED_RETURN = { label: "Задержка возврата", amount: 1000, clause: "4.2.7" } as const;
export function penaltyLabel(code: string) {
  return code === "DELAYED_RETURN" ? DELAYED_RETURN.label : MANUAL_PENALTIES[code as ManualPenaltyCode]?.label ?? "Штраф";
}
