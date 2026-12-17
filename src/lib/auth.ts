import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession, type Session } from "./session";
import { db } from "./db";

export function credentialVersion(passwordHash: string): string {
  return createHash("sha256").update(passwordHash).digest("base64url");
}

export async function getSession(): Promise<Session | null> {
  const jar = await cookies();
  const session = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const user = await db.user.findUnique({
    where: { id: session.uid },
    select: { name: true, passwordHash: true },
  });
  if (!user || credentialVersion(user.passwordHash) !== session.credential) return null;
  return { uid: session.uid, name: user.name };
}

/** Для серверных действий: middleware защищает страницы, но действие можно вызвать напрямую. */
export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}
