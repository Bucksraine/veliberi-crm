import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { buildContractDocx } from "@/lib/docx";
import { companySettings } from "@/lib/settings";
import { botLink } from "@/lib/bot/messages";

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  const id = Number((await params).id);
  const c = Number.isInteger(id)
    ? await db.contract.findUnique({ where: { id }, include: { client: true, bike: true, tariff: true } })
    : null;
  if (!c) return NextResponse.json({ error: "Договор не найден" }, { status: 404 });

  const company = await companySettings();
  const buf = await buildContractDocx(
    {
      number: c.number,
      date: fmtDate(c.startAt),
      city: company.city,
      requisites: company.requisites,
      fio: c.client.fullName,
      passport: c.client.passport,
      phone: c.client.phone,
      bike: c.bike.code,
      price: c.price,
      tariffCode: c.tariff.code,
    },
    botLink(c.client.botLinkCode),
  );
  const name = `Договор_${c.number}_${c.bike.code}.docx`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="contract_${c.number}.docx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
