/** Склонение периода для текстов: «за неделю», «в неделю». Без зависимостей — годится и для клиента. */
export function periodWords(tariffCode: string): { per: string; for: string } {
  switch (tariffCode) {
    case "day":
      return { per: "в сутки", for: "за сутки" };
    case "month":
      return { per: "в месяц", for: "за месяц" };
    default:
      return { per: "в неделю", for: "за неделю" };
  }
}
