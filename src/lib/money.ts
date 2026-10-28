const NBSP = " ";

/** 168 000 ₽ — пробелы неразрывные, чтобы сумма не переносилась. */
export function rub(n: number): string {
  return `${Math.round(n).toLocaleString("ru-RU").replace(/\s/g, NBSP)}${NBSP}₽`;
}

/** 168 000 без знака рубля */
export function num(n: number): string {
  return Math.round(n).toLocaleString("ru-RU").replace(/\s/g, NBSP);
}

const ONES_M = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const ONES_F = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = ["десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"];
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];

function triad(n: number, feminine: boolean): string[] {
  const out: string[] = [];
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const o = n % 10;
  if (h) out.push(HUNDREDS[h]);
  if (t === 1) out.push(TEENS[o]);
  else {
    if (t) out.push(TENS[t]);
    if (o) out.push((feminine ? ONES_F : ONES_M)[o]);
  }
  return out;
}

function pluralForm(n: number, forms: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}

/** 4000 → «четыре тысячи», 14000 → «четырнадцать тысяч». Поддерживает до 999 999 999. */
export function numberToWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "ноль";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const words: string[] = [];
  if (millions) words.push(...triad(millions, false), pluralForm(millions, ["миллион", "миллиона", "миллионов"]));
  if (thousands) words.push(...triad(thousands, true), pluralForm(thousands, ["тысяча", "тысячи", "тысяч"]));
  if (rest) words.push(...triad(rest, false));
  return words.join(" ");
}

/** 4 000 (четыре тысячи) рублей 00 копеек */
export function rubInWords(n: number): string {
  const rubWord = pluralForm(n, ["рубль", "рубля", "рублей"]);
  return `${num(n)} (${numberToWords(n)}) ${rubWord} 00 копеек`;
}
