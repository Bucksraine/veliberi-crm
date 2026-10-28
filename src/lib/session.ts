import { SignJWT, jwtVerify } from "jose";

// Без Prisma и node-зависимостей: модуль используется и в middleware (edge runtime).

export const SESSION_COOKIE = "vb_session";
export const SESSION_TTL_DAYS = 30;

export type Session = { uid: number; name: string };

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET не задан или короче 32 символов (см. .env.example)");
  return new TextEncoder().encode(secret);
}

export async function signSession(s: Session): Promise<string> {
  return new SignJWT({ name: s.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(s.uid))
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_DAYS}d`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    return { uid: Number(payload.sub), name: String(payload.name ?? "") };
  } catch {
    return null;
  }
}
