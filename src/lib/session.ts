import { SignJWT, jwtVerify } from "jose";

// Без Prisma и node-зависимостей: модуль используется и в middleware (edge runtime).
// Две независимые сессии: администратор CRM и курьер в кабинете. Токен одной не подходит к другой (aud).

export const SESSION_COOKIE = "vb_session";
export const COURIER_COOKIE = "vb_courier";
export const SESSION_TTL_DAYS = 30;
export const COURIER_TTL_DAYS = 90;

export type Session = { uid: number; name: string };
export type CourierSession = { cid: number };

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов (см. .env.example)");
  return new TextEncoder().encode(secret);
}

export async function signSession(s: Session): Promise<string> {
  return new SignJWT({ name: s.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(s.uid))
    .setAudience("admin")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_DAYS}d`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "admin" });
    return { uid: Number(payload.sub), name: String(payload.name ?? "") };
  } catch {
    return null;
  }
}

export async function signCourier(s: CourierSession): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(s.cid))
    .setAudience("courier")
    .setIssuedAt()
    .setExpirationTime(`${COURIER_TTL_DAYS}d`)
    .sign(key());
}

export async function verifyCourier(token: string | undefined): Promise<CourierSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "courier" });
    return { cid: Number(payload.sub) };
  } catch {
    return null;
  }
}
