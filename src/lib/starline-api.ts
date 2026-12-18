import { createHash } from "node:crypto";

const STARLINE_ID = "https://id.starline.ru";
const STARLINE_API = "https://developer.starline.ru";
const HOUR = 60 * 60_000;
const LIMIT_BYTES = 4_000_000;

export type StarlineFailure = "UNAUTHORIZED" | "ACCESS" | "INTERACTION" | "LIMIT" | "NETWORK" | "FORMAT" | "ACCOUNT";
export class StarlineError extends Error {
  constructor(readonly code: StarlineFailure, readonly retryAt?: Date) { super(code); }
}

export type StarlineCredentials = {
  userToken?: string;
  appId?: string;
  appSecret?: string;
  login?: string;
  passwordSha1?: string;
};

export function starlineCredentials(env: Readonly<Record<string, string | undefined>> = process.env): StarlineCredentials | null {
  if (env.STARLINE_MODE !== "read" || env.VELIBERI_MODE === "demo") return null;
  const { STARLINE_USER_TOKEN: userToken, STARLINE_APP_ID: appId, STARLINE_APP_SECRET: appSecret,
    STARLINE_LOGIN: login, STARLINE_PASSWORD_SHA1: passwordSha1 } = env;
  const loginCredentials = appId && /^\d{1,32}$/.test(appId) && appSecret && login && /^[a-f0-9]{40}$/i.test(passwordSha1 ?? "")
    ? { appId, appSecret, login, passwordSha1: passwordSha1!.toLowerCase() } : null;
  return userToken?.trim() ? { ...loginCredentials, userToken: userToken.trim() } : loginCredentials;
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value : null;
function numeric(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value))) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function bounded(value: unknown, min: number, max: number) {
  const parsed = numeric(value);
  return parsed !== null && parsed >= min && parsed <= max ? parsed : null;
}
function at(value: unknown) {
  const seconds = bounded(value, 1, 4_102_444_800);
  return seconds !== null && Number.isInteger(seconds) ? new Date(seconds * 1000) : null;
}
function id(value: unknown) {
  return (typeof value === "string" || (typeof value === "number" && Number.isSafeInteger(value))) && /^\d{1,32}$/.test(String(value))
    ? String(value) : null;
}
const digest = (value: string) => createHash("md5").update(value, "utf8").digest("hex");

export type StarlinePosition = { lat: number; lng: number; fixAt: Date; speedKmh: number | null; accuracyM: number | null };
export type StarlinePositionSource = "user-info" | "device-list" | "position-v1" | "data-v3";

export function normalizeStarlinePosition(value: unknown, source: StarlinePositionSource): StarlinePosition | null {
  const point = record(value);
  if (!point) return null;
  // The actual STAGE 05.1 account confirmed that only data-v3 swaps the axes.
  const [latitude, longitude] = source === "data-v3" ? [point.y, point.x] : [point.x, point.y];
  const lat = bounded(latitude, -90, 90);
  const lng = bounded(longitude, -180, 180);
  const fixAt = at(point.ts);
  if (lat === null || lng === null || (lat === 0 && lng === 0) || !fixAt) return null;
  return { lat, lng, fixAt, speedKmh: bounded(point.s, 0, 1000), accuracyM: bounded(point.r, 0, 50_000) };
}

export type StarlineReading = {
  externalId: string; alias: string | null; typeCode: number | null; connection: "ONLINE" | "OFFLINE" | "UNKNOWN";
  activityAt: Date | null; position: StarlinePosition | null;
  voltageV: number | null; trackerPercent: number | null; telemetryAt: Date | null;
};

function reading(value: unknown, source: "user-info" | "data-v3"): StarlineReading {
  const data = record(value);
  const externalId = id(data?.device_id);
  if (!externalId || !data) throw new StarlineError("FORMAT");
  const status = data.status;
  const common = record(data.common);
  const telemetryAt = at(common?.ts);
  const typeCode = bounded(data.type, 0, 2_147_483_647);
  const alias = text(data.alias);
  if (alias && alias.length > 512) throw new StarlineError("FORMAT");
  return {
    externalId, alias, typeCode: Number.isInteger(typeCode) ? typeCode : null,
    connection: status === 1 || status === "1" || status === "online" ? "ONLINE"
      : status === 2 || status === "2" || status === "offline" ? "OFFLINE" : "UNKNOWN",
    activityAt: at(source === "data-v3" ? data.activity_ts : data.ts_activity),
    position: normalizeStarlinePosition(data.position, source),
    voltageV: telemetryAt && common?.battery_type === "volt" ? bounded(common.battery, 0, 1000) : null,
    trackerPercent: telemetryAt && common?.battery_type === "percent" ? bounded(common.battery, 0, 100) : null,
    telemetryAt,
  };
}

function listRows(data: RecordValue) {
  const owned = data.devices;
  const shared = data.shared_devices;
  if (!Array.isArray(owned) || (shared != null && !Array.isArray(shared))) throw new StarlineError("FORMAT");
  const result = new Map<string, StarlineReading>();
  for (const raw of [...owned, ...(shared ?? [])]) {
    const device = reading(raw, "user-info");
    if (!result.has(device.externalId)) result.set(device.externalId, device);
  }
  return [...result.values()];
}

type AuthSession = { cookie: string; accountId: string; until: number };
type Options = { transport?: typeof fetch; beforeRequest?: () => Promise<void>; onLimit?: (retryAt?: Date) => Promise<void>; onInteraction?: () => Promise<void>; now?: () => number };
export type RoutePoint = { lat: number; lng: number; at: number; speed: number | null };
export type StarlineTracks = RoutePoint[][];

export function normalizeStarlineTracks(way: unknown, begin: number, end: number): StarlineTracks {
  if (!Array.isArray(way)) throw new StarlineError("FORMAT");
  const tracks: StarlineTracks = [];
  for (const raw of way) {
    const entry = record(raw);
    if (entry?.type !== "TRACK") continue;
    if (!Array.isArray(entry.nodes)) throw new StarlineError("FORMAT");
    let track: RoutePoint[] = [];
    for (const node of entry.nodes) {
      const row = record(node);
      const lat = bounded(row?.x, -90, 90);
      const lng = bounded(row?.y, -180, 180);
      const time = bounded(row?.t, begin, end);
      if (lat === null || lng === null || (lat === 0 && lng === 0) || time === null
        || (track.length && time < track[track.length - 1].at)) {
        if (track.length) tracks.push(track);
        track = [];
        continue;
      }
      track.push({ lat, lng, at: time, speed: bounded(row?.s, 0, 1000) });
    }
    if (track.length) tracks.push(track);
  }
  return tracks;
}

export class StarlineAdapter {
  private session?: AuthSession;
  private userToken?: string;
  private appToken?: { token: string; until: number };
  private authorizing?: Promise<AuthSession>;
  private readonly transport: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly credentials: StarlineCredentials, private readonly options: Options = {}) {
    this.userToken = credentials.userToken;
    this.transport = options.transport ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private retryTime(value: string | null) {
    if (!value) return undefined;
    if (/^\d{1,7}$/.test(value)) return new Date(this.now() + Number(value) * 1000);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed) : undefined;
  }

  private async request(url: URL, init: RequestInit = {}) {
    await this.options.beforeRequest?.();
    let response: Response;
    try {
      response = await this.transport(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    } catch { throw new StarlineError("NETWORK"); }
    const failHttp = this.failure(response.status, this.retryTime(response.headers.get("retry-after")));
    if (failHttp) {
      if (failHttp.code === "LIMIT") await this.options.onLimit?.(failHttp.retryAt);
      throw failHttp;
    }
    let data: RecordValue | null;
    try {
      const body = await response.arrayBuffer();
      if (body.byteLength > LIMIT_BYTES) throw new Error();
      // Real observations were UTF-8. Reject undecodable aliases rather than silently corrupting them.
      data = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
    } catch { throw new StarlineError("FORMAT"); }
    if (!data) throw new StarlineError("FORMAT");
    const failBody = this.failure(numeric(data.code), this.retryTime(response.headers.get("retry-after")));
    if (failBody) {
      if (failBody.code === "LIMIT") await this.options.onLimit?.(failBody.retryAt);
      throw failBody;
    }
    return { data, response };
  }

  private failure(status: number | null, retryAt?: Date) {
    if (status === 429) return new StarlineError("LIMIT", retryAt);
    if (status === 401) return new StarlineError("UNAUTHORIZED");
    if (status === 403 || status === 405) return new StarlineError("ACCESS");
    if (status !== null && status >= 500) return new StarlineError("NETWORK");
    if (status !== null && status >= 400) return new StarlineError("FORMAT");
    return null;
  }

  private async authenticateUser() {
    const { appId, appSecret, login, passwordSha1 } = this.credentials;
    if (!appId || !appSecret || !login || !passwordSha1) throw new StarlineError("INTERACTION");
    if (!this.appToken || this.appToken.until <= this.now()) {
      const url = (method: string, secret: string) => {
        const path = new URL("/apiV3/application/" + method + "/", STARLINE_ID);
        path.search = new URLSearchParams({ appId, secret }).toString();
        return path;
      };
      const codeData = (await this.request(url("getCode", digest(appSecret)))).data;
      const code = text(record(codeData.desc)?.code);
      if (numeric(codeData.state) !== 1 || !code) throw new StarlineError("ACCESS");
      const tokenData = (await this.request(url("getToken", digest(appSecret + code)))).data;
      const token = text(record(tokenData.desc)?.token);
      if (numeric(tokenData.state) !== 1 || !token) throw new StarlineError("ACCESS");
      this.appToken = { token, until: this.now() + 3.5 * HOUR };
    }
    const { data } = await this.request(new URL("/apiV3/user/login/", STARLINE_ID), {
      method: "POST", headers: { token: this.appToken.token }, body: new URLSearchParams({ login, pass: passwordSha1 }),
    });
    const details = record(data.desc);
    const userToken = text(details?.user_token);
    if (numeric(data.state) !== 1 || !userToken) {
      if (details?.captchaSid || details?.contactId || /need confirmation/i.test(String(details?.message ?? ""))) throw new StarlineError("INTERACTION");
      this.appToken = undefined;
      throw new StarlineError("ACCESS");
    }
    this.userToken = userToken;
  }

  private async exchange() {
    const { response, data } = await this.request(new URL("/json/v2/auth.slid", STARLINE_API), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slid_token: this.userToken }),
    });
    const cookie = response.headers.getSetCookie().map((entry) => /^slnet=([A-Za-z0-9_-]+)(?:;|$)/i.exec(entry)?.[1]).find(Boolean);
    const accountId = id(data.user_id);
    if (!cookie || !accountId || numeric(data.code) !== 200) throw new StarlineError("UNAUTHORIZED");
    return { cookie, accountId, until: this.now() + 23 * HOUR };
  }

  private async authenticate() {
    const reused = !!this.userToken;
    if (!reused) await this.authenticateUser();
    try { return await this.exchange(); }
    catch (error) {
      if (!reused || !(error instanceof StarlineError) || error.code !== "UNAUTHORIZED") throw error;
      await this.authenticateUser();
      return this.exchange();
    }
  }

  private async getSession() {
    if (this.session && this.session.until > this.now()) return this.session;
    if (!this.authorizing) this.authorizing = this.authenticate().then((session) => this.session = session)
      .catch(async (error: unknown) => {
        if (error instanceof StarlineError && error.code === "INTERACTION" && !error.retryAt) await this.options.onInteraction?.();
        throw error;
      }).finally(() => { this.authorizing = undefined; });
    return this.authorizing;
  }

  private async read(path: (session: AuthSession) => string, body?: object) {
    const run = async (session: AuthSession) => {
      const headers = { cookie: "slnet=" + session.cookie, ...(body ? { "content-type": "application/json" } : {}) };
      const { data } = await this.request(new URL(path(session), STARLINE_API),
        body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
      if (numeric(data.code) !== 200) throw new StarlineError("FORMAT");
      return { data, accountId: session.accountId };
    };
    const first = await this.getSession();
    try { return await run(first); }
    catch (error) {
      if (!(error instanceof StarlineError) || error.code !== "UNAUTHORIZED") throw error;
      if (this.session === first) this.session = undefined;
      return run(await this.getSession());
    }
  }

  async list() {
    const { data, accountId } = await this.read((session) => "/json/v2/user/" + session.accountId + "/user_info");
    return { accountId, devices: listRows(data) };
  }

  async ways(externalId: string, expectedAccountId: string, begin: number, end: number) {
    if (!id(externalId) || !Number.isInteger(begin) || !Number.isInteger(end) || begin < 1 || end <= begin || end - begin > 86_400) {
      throw new StarlineError("FORMAT");
    }
    const { data } = await this.read((session) => {
      if (session.accountId !== expectedAccountId) throw new StarlineError("ACCOUNT");
      return "/json/v1/device/" + externalId + "/ways";
    }, { begin, end, split_way: false, dt_max: 2 });
    return normalizeStarlineTracks(data.way, begin, end);
  }

  async detail(externalId: string, expectedAccountId: string) {
    if (!id(externalId)) throw new StarlineError("FORMAT");
    const { data, accountId } = await this.read((session) => {
      if (session.accountId !== expectedAccountId) throw new StarlineError("ACCOUNT");
      return "/json/v3/device/" + externalId + "/data";
    });
    const device = reading(data.data, "data-v3");
    if (device.externalId !== externalId) throw new StarlineError("FORMAT");
    return { accountId, device };
  }
}
