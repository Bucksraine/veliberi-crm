export function readPositiveId(value: string) {
  const number = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(number) && number <= 2_147_483_647 ? number : null;
}

export function checkDocumentOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return ["https:", "http:"].includes(url.protocol) && url.host === request.headers.get("host") &&
      request.headers.get("sec-fetch-site") !== "cross-site";
  } catch { return false; }
}

export function documentError(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}
