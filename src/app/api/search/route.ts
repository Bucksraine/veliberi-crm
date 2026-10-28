import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { maskPhone } from "@/lib/format";

export async function GET(req: NextRequest) {
  if (!(await getSession())) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ clients: [], bikes: [] });

  const digits = q.replace(/\D/g, "");
  const bikeQ = q.toUpperCase().replace(/^VB-?/, "");
  // SQLite LIKE не учитывает регистр кириллицы — фильтруем ФИО в JS (клиентов немного).
  const [allClients, bikes] = await Promise.all([
    db.client.findMany({
      select: {
        id: true,
        fullName: true,
        phone: true,
        contracts: { where: { status: "ACTIVE" }, select: { bike: { select: { code: true } } } },
      },
    }),
    db.bike.findMany({
      where: { code: { contains: bikeQ } },
      take: 6,
      orderBy: { code: "asc" },
      select: { code: true, status: true, contracts: { where: { status: "ACTIVE" }, select: { client: { select: { fullName: true } } } } },
    }),
  ]);
  const ql = q.toLowerCase();
  const clients = allClients
    .filter(
      (c) =>
        c.fullName.toLowerCase().includes(ql) ||
        (digits.length >= 3 && c.phone.replace(/\D/g, "").includes(digits)) ||
        c.contracts.some((k) => k.bike.code.includes(bikeQ) && bikeQ.length >= 2),
    )
    .slice(0, 6)
    .map((c) => ({ id: c.id, name: c.fullName, phone: maskPhone(c.phone), bike: c.contracts[0]?.bike.code ?? null }));

  return NextResponse.json({
    clients,
    bikes: bikes.map((b) => ({ code: b.code, status: b.status, client: b.contracts[0]?.client.fullName ?? null })),
  });
}
