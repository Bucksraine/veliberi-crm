import { NextResponse, type NextRequest } from "next/server";
import { COURIER_COOKIE, SESSION_COOKIE, verifyCourier, verifySession } from "./lib/session";
import { isDemo } from "./lib/demo";

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path === "/api/health") return NextResponse.next();

  // Кабинет курьера (/app) — своя сессия, вход по телефону.
  if (path === "/app" || path.startsWith("/app/")) {
    if (!isDemo()) return new NextResponse(null, { status: 404 });
    const courier = await verifyCourier(req.cookies.get(COURIER_COOKIE)?.value);
    const isLogin = path === "/app/login";
    if (!courier && !isLogin) return NextResponse.redirect(new URL("/app/login", req.url));
    if (courier && isLogin) return NextResponse.redirect(new URL("/app", req.url));
    return NextResponse.next();
  }

  // Договор в DOCX скачивают и администратор, и курьер (свой) — проверка внутри маршрута.
  if (path.startsWith("/api/contracts/")) return NextResponse.next();

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  const isLogin = path === "/login";
  if (!session && !isLogin) {
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
    }
    const url = new URL("/login", req.url);
    if (path !== "/") url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Всё, кроме статики Next и файлов из public/ (у них есть расширение).
  matcher: ["/((?!_next/|.*\\.[a-zA-Z0-9]+$).*)"],
};
