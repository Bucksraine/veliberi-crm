/** «Алишер Каримов» → «АК», «Иванов Сергей Петрович» → «ИС». */
export function initials(fullName: string): string {
  return fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

/** «Алишер Каримов» → «Алишер К.» */
export function shortName(fullName: string): string {
  const [a, b] = fullName.trim().split(/\s+/);
  return b ? `${a} ${b.charAt(0)}.` : a;
}

/** +7 901 318-12-40 → +7 9•• ••• 12 40 — в списках телефон скрыт, полностью он виден в карточке. */
export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 11) return phone;
  return `+${d[0]} ${d[1]}•• ••• ${d.slice(7, 9)} ${d.slice(9, 11)}`;
}

/** Паспорт в карточке: серия видна, номер — последние 2 цифры. */
export function maskPassport(p: string): string {
  const d = p.replace(/\D/g, "");
  if (d.length < 10) return p;
  return `${d.slice(0, 2)} ${d.slice(2, 4)} ••••${d.slice(8)}`;
}

/** Нормализация телефона к виду +7 900 000-00-00 (для российских номеров). */
export function normalizePhone(input: string): string {
  let d = input.replace(/\D/g, "");
  if (d.length === 10) d = "7" + d;
  if (d.length === 11 && d[0] === "8") d = "7" + d.slice(1);
  if (d.length !== 11) return input.trim();
  return `+${d[0]} ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
}

export function normalizePassport(input: string): string {
  const d = input.replace(/\D/g, "");
  if (d.length !== 10) return input.trim();
  return `${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4)}`;
}

/** «@Ivan_Kur», «t.me/ivan_kur», «https://t.me/ivan_kur» → «ivan_kur». Пустая строка → null. */
export function normalizeTgUsername(input: string | null | undefined): string | null {
  const v = (input ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .toLowerCase();
  return v || null;
}

export const TG_USERNAME_RE = /^[a-z][a-z0-9_]{4,31}$/;

export function signed(n: number, suffix = ""): string {
  if (n === 0) return `0${suffix}`;
  return `${n > 0 ? "+" : "−"}${Math.abs(n)}${suffix}`;
}
