import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { spawnSync } from "node:child_process";

const ID = "https://id.starline.ru";
const API = "https://developer.starline.ru";
const limit = 32;
const trace = [];
const followUp = process.argv.includes("--follow-up");

class ProbeError extends Error {
  constructor(stage, outcome) {
    super(outcome);
    this.stage = stage;
    this.outcome = outcome;
  }
}

const md5 = (value) => createHash("md5").update(value, "utf8").digest("hex");
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value) => (typeof value === "number" || (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value))) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const idOf = (value) => ((typeof value === "number" && Number.isSafeInteger(value)) || typeof value === "string") &&
  /^\d{1,32}$/.test(String(value)) ? String(value) : null;
const present = (value) => typeof value === "string" && value.trim().length > 0;
const timestamp = (value) => {
  const parsed = number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 5_000_000_000 ? parsed : null;
};

async function call(stage, url, options = {}) {
  if (trace.length >= limit) throw new ProbeError(stage, "DIAGNOSTIC_LIMIT");
  let response;
  try {
    response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(12000) });
  } catch {
    trace.push({ stage, outcome: "NETWORK_OR_TIMEOUT" });
    throw new ProbeError(stage, "NETWORK_OR_TIMEOUT");
  }
  const header = response.headers.get("content-type") ?? "";
  let encoding = "utf-8";
  let result;
  try {
    const data = await response.arrayBuffer();
    if (data.byteLength > 4_000_000) throw new Error();
    let decoded;
    try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch {
      encoding = "byte-preserving fallback";
      decoded = Buffer.from(data).toString("latin1");
    }
    result = JSON.parse(decoded);
  } catch { result = null; }
  const entry = {
    stage, http: response.status, json: isObject(result), encoding,
    code: number(result?.code), state: number(result?.state),
    charset: header.match(/charset\s*=\s*(utf-8|utf8|iso-8859-1|windows-1251)\b/i)?.[1]?.toLowerCase() ?? null,
  };
  trace.push(entry);
  if (response.status === 429 || entry.code === 429) throw new ProbeError(stage, "RATE_LIMIT");
  return { response, result };
}

function requiredSecret(key) {
  const secret = process.env[key];
  if (!present(secret)) throw new ProbeError("local-input", "MISSING_SECRET");
  return secret;
}

async function appAuth() {
  const appId = requiredSecret("STARLINE_APP_ID");
  const secret = requiredSecret("STARLINE_APP_SECRET");
  if (!idOf(appId)) throw new ProbeError("local-input", "INVALID_APPLICATION_ID");

  const query = (path, appSecret) => {
    const url = new URL(path, ID);
    url.search = new URLSearchParams({ appId, secret: appSecret });
    return url;
  };
  const code = await call("app-code", query("/apiV3/application/getCode/", md5(secret)));
  if (number(code.result?.state) !== 1 || !present(code.result?.desc?.code)) {
    const reason = String(code.result?.desc?.message ?? "");
    const outcome = /password|secret|парол/i.test(reason) ? "BAD_APP_SECRET" :
      /not found|не найден/i.test(reason) ? "APP_NOT_FOUND" : "APP_CODE_REJECTED";
    throw new ProbeError("app-code", outcome);
  }
  const token = await call("app-token", query("/apiV3/application/getToken/", md5(secret + code.result.desc.code)));
  if (number(token.result?.state) !== 1 || !present(token.result?.desc?.token)) {
    throw new ProbeError("app-token", "APP_TOKEN_REJECTED");
  }
  return token.result.desc.token;
}

function protectChallenge(appToken) {
  const path = process.env.STARLINE_CHALLENGE_PATH;
  if (!path || process.platform !== "win32") return;
  const command = "$json=[Console]::In.ReadToEnd(); $cipher=ConvertTo-SecureString -String $json -AsPlainText -Force | ConvertFrom-SecureString; Set-Content -LiteralPath $env:STARLINE_CHALLENGE_PATH -Value $cipher -Encoding Ascii";
  const child = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    input: JSON.stringify({ appToken }), stdio: ["pipe", "ignore", "ignore"], windowsHide: true,
    timeout: 5000,
  });
  if (child.status !== 0) throw new ProbeError("local-input", "CHALLENGE_STORAGE_FAILED");
}

async function login() {
  const login = requiredSecret("STARLINE_LOGIN");
  const pass = requiredSecret("STARLINE_PASSWORD_SHA1");
  if (!/^[a-f0-9]{40}$/.test(pass)) throw new ProbeError("local-input", "INVALID_PASSWORD_INPUT");
  const sms = process.env.STARLINE_SMS_CODE;
  let appToken;
  if (sms) {
    if (!/^\d{3,12}$/.test(sms)) throw new ProbeError("local-input", "INVALID_SMS_FORMAT");
    appToken = requiredSecret("STARLINE_RESUME_APP_TOKEN");
  } else appToken = await appAuth();
  const body = new URLSearchParams({ login, pass });
  if (sms) body.set("smsCode", sms);
  const auth = await call("starline-id-login", new URL("/apiV3/user/login/", ID), {
    method: "POST", headers: { token: appToken }, body,
  });
  if (number(auth.result?.state) !== 1 || !present(auth.result?.desc?.user_token)) {
    const info = auth.result?.desc;
    if (info?.captchaSid) throw new ProbeError("starline-id-login", "CAPTCHA_REQUIRED");
    if (info?.contactId || /need confirmation/i.test(String(info?.message ?? ""))) {
      protectChallenge(appToken);
      throw new ProbeError("starline-id-login", sms ? "SMS_REJECTED_OR_EXPIRED" : "SMS_REQUIRED");
    }
    throw new ProbeError("starline-id-login", "LOGIN_REJECTED");
  }
  const session = await call("webapi-session", new URL("/json/v2/auth.slid", API), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ slid_token: auth.result.desc.user_token }),
  });
  const cookies = session.response.headers.getSetCookie();
  const cookie = cookies.map((value) => /^slnet=([A-Za-z0-9_-]+)(?:;|$)/i.exec(value)?.[1]).find(Boolean);
  const userId = idOf(session.result?.user_id);
  if (!cookie || !userId || number(session.result?.code) !== 200) throw new ProbeError("webapi-session", "SESSION_REJECTED");
  return { cookie, userId };
}

function statusOf(status) {
  if (status === "online" || status === 1 || status === "1" || status === true) return "online";
  if (status === "offline" || status === 2 || status === "2" || status === false) return "offline";
  return "unknown";
}

function positionOf(position) {
  if (!isObject(position)) return { shape: position === null ? "null" : "absent", coordinates: false, fixTime: false, speed: false };
  const x = number(position.x);
  const y = number(position.y);
  const hasPair = x !== null && y !== null;
  return { shape: "object", coordinates: hasPair, zeroPair: hasPair && x === 0 && y === 0,
    fixTime: !!timestamp(position.ts), speed: number(position.s) !== null, radius: number(position.r) !== null };
}

function sameFix(list, detail) {
  if (!isObject(list) || !isObject(detail)) return "unavailable";
  if (!timestamp(list.ts) || timestamp(list.ts) !== timestamp(detail.ts)) return "not-comparable";
  const coords = [list.x, list.y, detail.x, detail.y].map(number);
  if (coords.some((value) => value === null)) return "unavailable";
  const [a, b, x, y] = coords;
  const same = (left, right) => Math.abs(left - right) <= 0.000002;
  if (same(a, x) && same(b, y)) return "same-axis-order";
  if (same(a, y) && same(b, x)) return "swapped";
  return "different";
}

function axisClue(position) {
  const x = number(position?.x);
  const y = number(position?.y);
  if (x === null || y === null) return "missing";
  const metro = (lat, lon) => lat >= 55 && lat <= 56.3 && lon >= 36.5 && lon <= 38.7;
  if (metro(x, y)) return "x-is-latitude";
  if (metro(y, x)) return "y-is-latitude";
  return "not-determined";
}

function providerModelName(name) {
  if (typeof name !== "string") return null;
  const cleaned = name.trim();
  // Only short manufacturer type labels, never a user alias or a numeric hardware identifier.
  return /^[\p{L}][\p{L}\p{N} _.-]{0,40}$/u.test(cleaned) && !/\d{5,}/.test(cleaned) ? cleaned : null;
}

function deviceSummary(item, userInfo, detail, source) {
  const data = detail ?? userInfo ?? {};
  const fixation = data.position ?? item.pos;
  const fixTime = timestamp(fixation?.ts);
  const activity = timestamp(data.activity_ts ?? data.ts_activity);
  const typeName = providerModelName(data.typename);
  const model = (typeName ?? "").replaceAll("_", " ");
  return {
    key: source, hasName: [item.alias, data.alias].some(present),
    nameLooksLikeBikeCode: [item.alias, data.alias].some((alias) => typeof alias === "string" && /^VB-\d+$/i.test(alias.trim())),
    model: /\bM13[\s-]*V2\b/i.test(model) ? "M13v2" : /\bM13\b/i.test(model) ? "M13 (variant unspecified)" : present(model) ? "other or unrecognized" : "unknown",
    providerTypeName: typeName,
    typeCode: number(data.type),
    status: statusOf(data.status ?? item.status ?? userInfo?.status),
    rights: Array.isArray(item.shared ?? item.roles ?? userInfo?.roles) ? "shared" : item.shared === null || item.shared === false ? "owner" : "unknown",
    position: positionOf(fixation),
    listPosition: positionOf(item.pos),
    detailPosition: detail ? positionOf(detail.position) : null,
    activityTime: !!activity,
    activityComparedToFix: activity && fixTime ? activity === fixTime ? "same" : activity > fixTime ? "newer" : "older" : "unavailable",
    voltage: data.common?.battery_type === "volt" && number(data.common.battery) !== null,
    trackerPercent: data.common?.battery_type === "percent" && number(data.common.battery) !== null,
    electricBatteryPercentField: number(data.electric_status?.battery_percents) !== null,
    listVsDetailAxes: sameFix(item.pos, detail?.position),
    listVsUserInfoAxes: sameFix(item.pos, userInfo?.position),
    listAxisClue: axisClue(item.pos),
    userInfoAxisClue: axisClue(userInfo?.position),
    detailAxisClue: axisClue(detail?.position),
  };
}

function mergeById(items) {
  const result = new Map();
  let invalid = 0;
  let duplicates = 0;
  for (const device of items) {
    const key = idOf(device?.device_id);
    if (!key) { invalid++; continue; }
    if (result.has(key)) duplicates++;
    else result.set(key, device);
  }
  return { result, invalid, duplicates };
}

function historySummary(result, windowHours) {
  if (number(result?.code) !== 200 || !Array.isArray(result?.way)) return null;
  const recordTypes = {};
  let trackPoints = 0;
  let pointsWithSpeed = 0;
  for (const row of result.way) {
    const type = ["TZ", "TRACK", "STOP", "NO_SIGNAL"].includes(row?.type) ? row.type : "other";
    recordTypes[type] = (recordTypes[type] ?? 0) + 1;
    if (type !== "TRACK" || !Array.isArray(row.nodes)) continue;
    trackPoints += row.nodes.length;
    pointsWithSpeed += row.nodes.filter((point) => number(point?.s) !== null).length;
  }
  return { windowHours, records: result.way.length, recordTypes, trackPoints, pointsWithSpeed };
}

async function inspectHistory(session) {
  const headers = { cookie: "slnet=" + session.cookie };
  const info = await call("user-info-for-history", new URL("/json/v2/user/" + session.userId + "/user_info", API), { headers });
  if (number(info.result?.code) !== 200) throw new ProbeError("history", "NO_DOCUMENTED_FLEET_RESPONSE");
  const items = [...(info.result.devices ?? []), ...(info.result.shared_devices ?? [])];
  const candidates = items.map((item) => ({
    id: idOf(item.device_id), at: timestamp(item.position?.ts), speed: number(item.position?.s) ?? 0,
  })).filter((item) => item.id && item.at);
  candidates.sort((a, b) => Number(b.speed > 0) - Number(a.speed > 0) || b.at - a.at);
  const best = candidates[0];
  if (!best) return null;
  const end = Math.min(Math.floor(Date.now() / 1000), best.at + 60);
  const ways = await call("device-history-read-one-hour", new URL("/json/v1/device/" + best.id + "/ways", API), {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ begin: end - 3600, end, split_way: false }),
  });
  return historySummary(ways.result, 1);
}

async function inspectFleet(session) {
  const get = (stage, path, query) => {
    const url = new URL(path, API);
    if (query) url.search = new URLSearchParams(query);
    return call(stage, url, { headers: { cookie: "slnet=" + session.cookie } });
  };
  let limited = false;
  const optionalRead = async (probe) => {
    if (limited) return null;
    try { return await probe(); }
    catch (error) {
      if (!(error instanceof ProbeError)) throw error;
      limited ||= error.outcome === "RATE_LIMIT";
      return null;
    }
  };
  const userPath = "/user/" + session.userId;
  const list = await optionalRead(() => get("device-list", "/json/v1" + userPath + "/deviceList", { alias: "true", pos: "true", status: "true" }));
  const info = await optionalRead(() => get("user-info", "/json/v2" + userPath + "/user_info"));
  const listItems = number(list?.result?.code) === 200 && Array.isArray(list.result?.data?.devices) ? list.result.data.devices : null;
  const owned = Array.isArray(info?.result?.devices) ? info.result.devices : [];
  const shared = Array.isArray(info?.result?.shared_devices) ? info.result.shared_devices : [];
  const infoItems = number(info?.result?.code) === 200 && (Array.isArray(info.result?.devices) || Array.isArray(info.result?.shared_devices))
    ? [...owned, ...shared] : null;
  if (!listItems && !infoItems) throw new ProbeError("fleet", limited ? "RATE_LIMIT" : "NO_DOCUMENTED_FLEET_RESPONSE");

  const listed = mergeById(listItems ?? []);
  const enriched = mergeById(infoItems ?? []);
  const union = new Map([...enriched.result, ...listed.result]);
  const online = [...union].find(([key, item]) => statusOf(item.status ?? enriched.result.get(key)?.status) === "online");
  const offline = [...union].find(([key, item]) => statusOf(item.status ?? enriched.result.get(key)?.status) === "offline");
  const details = new Map();
  const selections = [online, offline ?? (!online ? [...union][0] : null)];
  if (followUp) {
    const sampleByType = new Map();
    for (const [key, item] of union) {
      const code = number(enriched.result.get(key)?.type ?? item.type);
      if (code !== null && !sampleByType.has(code)) sampleByType.set(code, [key, item]);
    }
    selections.push(...[...sampleByType.values()].slice(0, 4));
  }
  for (const selection of selections) {
    if (!selection || details.has(selection[0])) continue;
    const label = selection === online ? "online" : selection === offline ? "offline" : "type-sample";
    const path = "/device/" + selection[0];
    const sample = await optionalRead(() => get("device-data-" + label, "/json/v3" + path + "/data"));
    if (number(sample?.result?.code) === 200 && isObject(sample.result?.data)) details.set(selection[0], sample.result.data);
  }
  const sample = online ?? offline ?? [...union][0];
  let history = null;
  let positionProbe = null;
  if (sample) {
    const path = "/device/" + sample[0];
    const position = await optionalRead(() => get("device-position-sample", "/json/v1" + path + "/position"));
    if (number(position?.result?.code) === 200) {
      const reading = position.result?.device?.position;
      positionProbe = { ...positionOf(reading), axisClue: axisClue(reading),
        axisComparison: sameFix(reading, details.get(sample[0])?.position ?? sample[1].pos) };
    }
    const end = Math.floor(Date.now() / 1000);
    const historyWindow = followUp ? 20 : 2;
    const best = followUp ? [...union].sort(([a, first], [b, second]) => {
      const freshness = (id, item) => timestamp((item.pos ?? enriched.result.get(id)?.position)?.ts) ?? 0;
      return freshness(b, second) - freshness(a, first);
    })[0] : sample;
    const historyPath = "/json/v1/device/" + best[0] + "/ways";
    const ways = await optionalRead(() => call("device-history-read-sample", new URL(historyPath, API), {
      method: "POST", headers: { cookie: "slnet=" + session.cookie, "content-type": "application/json" },
      body: JSON.stringify({ begin: end - historyWindow * 3600, end, split_way: false }),
    }));
    history = historySummary(ways?.result, historyWindow);
  }
  const rows = [...union].map(([key, item], index) => deviceSummary(item, enriched.result.get(key), details.get(key), "device-" + (index + 1)));
  const count = (predicate) => rows.filter(predicate).length;
  const names = [...union].map(([key, item]) => item.alias ?? enriched.result.get(key)?.alias)
    .filter(present).map((value) => value.trim().normalize("NFKC").toLowerCase());
  const typeCodes = {};
  for (const { typeCode } of rows) {
    if (typeCode !== null) typeCodes[typeCode] = (typeCodes[typeCode] ?? 0) + 1;
  }
  return {
    uniqueVisible: union.size,
    diagnosticsLimitedByQuota: limited,
    listRows: listItems?.length ?? null, listInvalidIds: listed.invalid, listDuplicateIds: listed.duplicates,
    userInfoRows: infoItems?.length ?? null, infoInvalidIds: enriched.invalid, infoDuplicateIds: enriched.duplicates,
    ownedListedByUserInfo: infoItems ? owned.length : null, sharedListedByUserInfo: infoItems ? shared.length : null,
    onlyInList: listItems && infoItems ? [...listed.result.keys()].filter((id) => !enriched.result.has(id)).length : null,
    onlyInUserInfo: listItems && infoItems ? [...enriched.result.keys()].filter((id) => !listed.result.has(id)).length : null,
    aliasPresent: count((row) => row.hasName), aliasMatchesBikeCodePattern: count((row) => row.nameLooksLikeBikeCode),
    duplicateAliasRows: names.length - new Set(names).size, typeCodes, detailedDeviceCount: details.size,
    online: count((row) => row.status === "online"), offline: count((row) => row.status === "offline"),
    statusUnknown: count((row) => row.status === "unknown"),
    offlineWithCoordinates: count((row) => row.status === "offline" && row.position.coordinates),
    offlineWithoutCoordinates: count((row) => row.status === "offline" && !row.position.coordinates),
    coordinatePair: count((row) => row.position.coordinates), zeroCoordinatePair: count((row) => row.position.zeroPair),
    fixTime: count((row) => row.position.fixTime), activityTime: count((row) => row.activityTime),
    activityNewerThanFix: count((row) => row.activityComparedToFix === "newer"),
    activitySameAsFix: count((row) => row.activityComparedToFix === "same"),
    activityOlderThanFix: count((row) => row.activityComparedToFix === "older"),
    bulkAxes: {
      sameFixSameOrder: count((row) => row.listVsUserInfoAxes === "same-axis-order"),
      sameFixSwapped: count((row) => row.listVsUserInfoAxes === "swapped"),
      sameFixDifferent: count((row) => row.listVsUserInfoAxes === "different"),
      listPositionXY: count((row) => row.listAxisClue === "x-is-latitude"),
      listPositionYX: count((row) => row.listAxisClue === "y-is-latitude"),
      userInfoPositionXY: count((row) => row.userInfoAxisClue === "x-is-latitude"),
      userInfoPositionYX: count((row) => row.userInfoAxisClue === "y-is-latitude"),
    },
    speedField: count((row) => row.position.speed), explicitVoltageUnit: count((row) => row.voltage),
    trackerBatteryPercent: count((row) => row.trackerPercent),
    examples: rows.filter((row) => row.detailPosition !== null),
    positionProbe, history,
  };
}

async function main() {
  let summary;
  try {
    if (process.argv.includes("--app-only")) {
      await appAuth();
      summary = { outcome: "APPLICATION_AUTHENTICATED", trace };
    } else {
      const session = await login();
      if (process.argv.includes("--history-sample")) {
        const history = await inspectHistory(session);
        summary = { outcome: history ? "HISTORY_READ_CONFIRMED" : "HISTORY_UNAVAILABLE", history, trace };
      } else {
        const fleet = await inspectFleet(session);
        summary = { outcome: "FLEET_READ_CONFIRMED", fleet, trace };
      }
    }
  } catch (error) {
    summary = { outcome: error instanceof ProbeError ? error.outcome : "LOCAL_PROBE_ERROR",
      stage: error instanceof ProbeError ? error.stage : "unknown", trace };
    process.exitCode = 1;
  }
  const path = process.env.STARLINE_SUMMARY_PATH;
  if (path) {
    try { await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(summary, null, 2)); }
    catch { process.exitCode = 1; }
  }
  process.stdout.write(JSON.stringify(summary) + "\n");
}
void main();
