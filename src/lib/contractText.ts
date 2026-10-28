import { rubInWords } from "./money";
import { periodWords } from "./billing-words";

// Общий источник текста договора: предпросмотр в браузере и DOCX собираются из одних и тех же частей,
// поэтому то, что видно на экране, совпадает с файлом.

export type ContractFields = {
  number: number;
  date: string; // 25.10.2026
  city: string;
  requisites: string;
  fio: string;
  passport: string;
  phone: string;
  bike: string;
  price: number;
  tariffCode: string;
};

/** Текст пункта об оплате: «4 000 (четыре тысячи) рублей 00 копеек в неделю». */
export function priceText(price: number, tariffCode: string): string {
  return `${rubInWords(price)} ${periodWords(tariffCode).per}`;
}

/** Части абзацев: строки — обычный текст, объекты — подставленные значения (подсвечиваются). */
export type Part = string | { v: string };

export function contractParagraphs(f: ContractFields): Part[][] {
  return [
    [
      `${f.requisites}, именуемое в дальнейшем «Арендодатель», и `,
      { v: f.fio },
      ", паспорт ",
      { v: f.passport },
      ", именуемый в дальнейшем «Арендатор», заключили настоящий договор о нижеследующем:",
    ],
    ["1. Арендодатель передаёт Арендатору во временное пользование электровелосипед ", { v: f.bike }, ", оборудованный GPS-трекером."],
    ["2. Арендная плата составляет ", { v: priceText(f.price, f.tariffCode) }, "."],
    ["3. Связь с Арендатором: ", { v: f.phone }, "."],
  ];
}

export const DEFAULT_REQUISITES = "[Реквизиты Велибери]";
export const DEFAULT_CITY = "г. Москва";
