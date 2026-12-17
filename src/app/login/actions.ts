"use server";

import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { SESSION_COOKIE, SESSION_TTL_DAYS, signSession } from "@/lib/session";
import { credentialVersion } from "@/lib/auth";
import { isDemo, LEGACY_DEMO_PASSWORD } from "@/lib/demo";

// Простая защита от перебора: не больше 5 неудачных попыток за 10 минут на логин.
const failures = new Map<string, { n: number; until: number }>();

export type LoginState = { error?: string };

export async function login(_: LoginState, form: FormData): Promise<LoginState> {
  const loginName = String(form.get("login") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  if (!loginName || !password) return { error: "Введите логин и пароль" };
  if (loginName.length > 64 || Buffer.byteLength(password) > 72) return { error: "Неверный логин или пароль" };

  const f = failures.get(loginName);
  if (f && f.n >= 5 && f.until > Date.now()) return { error: "Слишком много попыток. Попробуйте через 10 минут." };

  const user = await db.user.findUnique({ where: { login: loginName } });
  const ok = user && (isDemo() || password !== LEGACY_DEMO_PASSWORD) && await bcrypt.compare(password, user.passwordHash);
  if (!user || !ok) {
    const cur = f && f.until > Date.now() ? f : { n: 0, until: 0 };
    failures.set(loginName, { n: cur.n + 1, until: Date.now() + 10 * 60_000 });
    return { error: "Неверный логин или пароль" };
  }
  failures.delete(loginName);

  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession({
    uid: user.id,
    name: user.name,
    credential: credentialVersion(user.passwordHash),
  }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_DAYS * 24 * 3600,
  });
  // Только внутренние пути — без открытого редиректа.
  redirect(next.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u0020]/.test(next) ? next : "/");
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
