import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getSbpImage } from "@/lib/sbp";

export async function GET() {
  if (!(await getSession())) return NextResponse.json({ error: "Требуется вход" }, { status: 401 });
  const img = await getSbpImage();
  if (!img) return NextResponse.json({ error: "QR не загружен" }, { status: 404 });
  return new NextResponse(new Uint8Array(img.data), {
    headers: { "Content-Type": img.mime, "Cache-Control": "private, no-store" },
  });
}
