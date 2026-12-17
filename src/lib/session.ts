import { SignJWT, jwtVerify } from "jose";
import { isDemo } from "./demo";

// Без Prisma и node-зависимостей: модуль используется и в middleware (edge runtime).
// Две независимые сессии: администратор CRM и курьер в кабинете. Токен одной не подходит к другой (aud).

export const SESSION_COOKIE = "vb_session";
export const COURIER_COOKIE = "vb_courier";
export const SESSION_TTL_DAYS = 30;
export const COURIER_TTL_DAYS = 90;

export type Session = { uid: number; name: string };
export type CourierSession = { cid: number };
type SignedSession = Session & { credential: string };

const issuer = () => isDemo() ? "veliberi-demo" : "veliberi-crm";

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов (см. .env.example)");
  return new TextEncoder().encode(secret);
}

export async function signSession(s: SignedSession): Promise<string> {
  return new SignJWT({ name: s.name, credential: s.credential })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(s.uid))
    .setIssuer(issuer())
    .setAudience("admin")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_DAYS}d`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<SignedSession | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "admin", issuer: issuer() });
    const uid = Number(payload.sub);
    if (!Number.isSafeInteger(uid) || uid < 1 || typeof payload.credential !== "string") return null;
    return { uid, name: String(payload.name ?? ""), credential: payload.credential };
  } catch {
    return null;
  }
}

export async function signCourier(s: CourierSession): Promise<string> {
  if (!isDemo()) throw new Error("Кабинет курьера недоступен");
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(s.cid))
    .setIssuer(issuer())
    .setAudience("courier")
    .setIssuedAt()
    .setExpirationTime(`${COURIER_TTL_DAYS}d`)
    .sign(key());
}

export async function verifyCourier(token: string | undefined): Promise<CourierSession | null> {
  if (!token || !isDemo()) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: "courier", issuer: issuer() });
    const cid = Number(payload.sub);
    return Number.isSafeInteger(cid) && cid > 0 ? { cid } : null;
  } catch {
    return null;
  }
}
