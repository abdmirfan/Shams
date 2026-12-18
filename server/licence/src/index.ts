// Noor licence server + admin dashboard. Contract: docs/licensing.md.
import { ADMIN_HTML, ADMIN_JS } from "./admin";
import { CODE_ALPHABET, normaliseCode, normaliseEmail, priceFor, type Tier } from "./shared";

export interface Env {
  DB: D1Database;
  PUBLIC_KEY: string;
  SIGNING_KEY: string;
  ADMIN_KEY: string;
}

const DEVICE_LIMIT = 2;
const TOKEN_DAYS = 14;
const RELEASE_LIMIT = 3; // remote sign-outs per licence per 30 days
const DAY = 86400;

const now = () => Math.floor(Date.now() / 1000);

// ---------- helpers ----------

const SEC_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...SEC_HEADERS } });
}
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);

const b64 = {
  enc(bytes: Uint8Array): string {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  dec(s: string): Uint8Array {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
  url(bytes: Uint8Array): string {
    return b64.enc(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  unurl(s: string): Uint8Array {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return b64.dec(s);
  },
};

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > 64 * 1024) return null;
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function log(env: Env, code: string | null, kind: string, detail: unknown = null) {
  await env.DB.prepare("INSERT INTO events (ts, code, kind, detail) VALUES (?, ?, ?, ?)")
    .bind(now(), code, kind, detail == null ? null : JSON.stringify(detail))
    .run();
}

function randomCode(): string {
  // 12 symbols from a 32-symbol alphabet = 60 bits; 256 % 32 == 0 so no modulo bias.
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const s = Array.from(bytes, (b) => CODE_ALPHABET[b % 32]).join("");
  return `NOOR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

// ---------- tokens ----------

interface Payload { v: 1; email: string; code: string; device: string; iat: number; exp: number }

let signKey: CryptoKey | null = null;
let verifyKey: CryptoKey | null = null;

async function sign(env: Env, p: Payload): Promise<string> {
  signKey ??= await crypto.subtle.importKey("pkcs8", b64.dec(env.SIGNING_KEY), { name: "Ed25519" }, false, ["sign"]);
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, signKey, bytes));
  return `${b64.url(bytes)}.${b64.url(sig)}`;
}

/** Signature-checked payload, or null. Expiry is NOT checked: an expired token may still refresh. */
async function verify(env: Env, token: string): Promise<Payload | null> {
  const [a, b, extra] = token.split(".");
  if (!a || !b || extra !== undefined) return null;
  try {
    verifyKey ??= await crypto.subtle.importKey("raw", b64.dec(env.PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
    const bytes = b64.unurl(a);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, verifyKey, b64.unurl(b), bytes))) return null;
    const p = JSON.parse(new TextDecoder().decode(bytes)) as Payload;
    return p && p.v === 1 && typeof p.code === "string" && typeof p.device === "string" ? p : null;
  } catch {
    return null;
  }
}

async function issue(env: Env, email: string, code: string, device: string): Promise<string> {
  const iat = now();
  return sign(env, { v: 1, email, code, device, iat, exp: iat + TOKEN_DAYS * DAY });
}

// ---------- public API (used by the Noor app) ----------

interface CodeRow { code: string; email: string | null; status: string; order_id: number | null }
interface DeviceRow { id: number; device: string; name: string | null; last_seen: number }

const activeDevices = (env: Env, code: string) =>
  env.DB.prepare("SELECT id, device, name, last_seen FROM devices WHERE code = ? AND signed_out_at IS NULL ORDER BY last_seen DESC")
    .bind(code)
    .all<DeviceRow>()
    .then((r) => r.results);

/** The licence for email + code, or an error code. Binds an unlinked (bulk) code to the email. */
async function findLicence(env: Env, emailIn: unknown, codeIn: unknown): Promise<{ row: CodeRow; email: string } | { error: string }> {
  const email = normaliseEmail(str(emailIn, 254));
  const code = normaliseCode(str(codeIn, 64));
  if (!email || !code) return { error: "bad_request" };
  const row = await env.DB.prepare("SELECT code, email, status, order_id FROM codes WHERE code = ?").bind(code).first<CodeRow>();
  if (!row || (row.email !== null && row.email !== email)) return { error: "bad_code" };
  if (row.status !== "active") return { error: "revoked" };
  if (row.email === null) {
    // First activation of a bulk code: bind it, unless someone else won the race.
    const r = await env.DB.prepare("UPDATE codes SET email = ?, bound_at = ? WHERE code = ? AND email IS NULL").bind(email, now(), code).run();
    if (!r.meta.changes) return findLicence(env, emailIn, codeIn);
    await log(env, code, "bound", { email });
    row.email = email;
  }
  return { row, email };
}

async function apiActivate(env: Env, body: Record<string, unknown>): Promise<Response> {
  const device = str(body.device, 128);
  if (!/^[0-9a-f]{64}$/.test(device)) return fail("bad_request");
  const found = await findLicence(env, body.email, body.code);
  if ("error" in found) return fail(found.error, found.error === "bad_request" ? 400 : 403);
  const { row, email } = found;
  const name = str(body.device_name, 80) || "Windows PC";
  const version = str(body.app_version, 40);
  const devices = await activeDevices(env, row.code);
  const mine = devices.find((d) => d.device === device);
  if (mine) {
    await env.DB.prepare("UPDATE devices SET last_seen = ?, name = ?, app_version = ? WHERE id = ?").bind(now(), name, version, mine.id).run();
  } else {
    if (devices.length >= DEVICE_LIMIT) {
      await log(env, row.code, "limit_hit", { name });
      return fail("device_limit", 409, { devices: devices.map(({ id, name, last_seen }) => ({ id, name, last_seen })) });
    }
    await env.DB.prepare("INSERT INTO devices (code, device, name, app_version, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(row.code, device, name, version, now(), now())
      .run();
    await log(env, row.code, "activated", { name, version });
  }
  const list = await activeDevices(env, row.code);
  return json({
    ok: true,
    token: await issue(env, email, row.code, device),
    devices: list.map((d) => ({ id: d.id, name: d.name, last_seen: d.last_seen, this: d.device === device })),
  });
}

async function apiRefresh(env: Env, body: Record<string, unknown>): Promise<Response> {
  const p = await verify(env, str(body.token, 4096));
  if (!p) return fail("bad_token", 403);
  const row = await env.DB.prepare("SELECT code, email, status FROM codes WHERE code = ?").bind(p.code).first<CodeRow>();
  if (!row || row.email !== p.email) return fail("bad_token", 403);
  if (row.status !== "active") return fail("revoked", 403);
  const dev = await env.DB.prepare("SELECT id FROM devices WHERE code = ? AND device = ? AND signed_out_at IS NULL").bind(p.code, p.device).first<{ id: number }>();
  if (!dev) return fail("signed_out", 403);
  await env.DB.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").bind(now(), dev.id).run();
  return json({ ok: true, token: await issue(env, p.email, p.code, p.device) });
}

async function apiSignout(env: Env, body: Record<string, unknown>): Promise<Response> {
  const p = await verify(env, str(body.token, 4096));
  if (!p) return fail("bad_token", 403);
  const r = await env.DB.prepare("UPDATE devices SET signed_out_at = ?, signed_out_by = 'self' WHERE code = ? AND device = ? AND signed_out_at IS NULL")
    .bind(now(), p.code, p.device)
    .run();
  if (r.meta.changes) await log(env, p.code, "signed_out", { by: "self" });
  return json({ ok: true });
}

async function apiRelease(env: Env, body: Record<string, unknown>): Promise<Response> {
  const found = await findLicence(env, body.email, body.code);
  if ("error" in found) return fail(found.error, found.error === "bad_request" ? 400 : 403);
  const id = Number(body.device_id_row);
  if (!Number.isInteger(id)) return fail("bad_request");
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE code = ? AND signed_out_by = 'other-device' AND signed_out_at > ?")
    .bind(found.row.code, now() - 30 * DAY)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= RELEASE_LIMIT) return fail("too_many_releases", 429);
  const r = await env.DB.prepare("UPDATE devices SET signed_out_at = ?, signed_out_by = 'other-device' WHERE id = ? AND code = ? AND signed_out_at IS NULL")
    .bind(now(), id, found.row.code)
    .run();
  if (!r.meta.changes) return fail("bad_request");
  await log(env, found.row.code, "signed_out", { by: "other-device", device_row: id });
  return json({ ok: true });
}

// ---------- admin API ----------

async function isAdmin(env: Env, req: Request): Promise<boolean> {
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16 || !got) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(got)), crypto.subtle.digest("SHA-256", enc.encode(env.ADMIN_KEY))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

const DEFAULT_SETTINGS = {
  unit_price: 25000,
  tiers: [{ min: 5, pct: 15 }] as Tier[],
  download_url: "",
};
type Settings = typeof DEFAULT_SETTINGS;

async function getSettings(env: Env): Promise<Settings> {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'pricing'").first<{ value: string }>();
  if (!r) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(r.value) as Partial<Settings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function cleanTiers(v: unknown): Tier[] | null {
  if (!Array.isArray(v) || v.length > 10) return null;
  const out: Tier[] = [];
  for (const t of v) {
    const min = Number((t as Tier)?.min), pct = Number((t as Tier)?.pct);
    if (!Number.isInteger(min) || min < 2 || min > 10000 || !(pct > 0 && pct < 100)) return null;
    out.push({ min, pct });
  }
  return out.sort((a, b) => a.min - b.min);
}

async function adminRoute(env: Env, req: Request, path: string): Promise<Response> {
  if (!(await isAdmin(env, req))) return fail("unauthorised", 401);
  const url = new URL(req.url);
  const body = req.method === "POST" ? await readJson(req) : {};
  if (body === null) return fail("bad_request");

  switch (`${req.method} ${path}`) {
    case "GET /admin/api/overview": {
      const s = await env.DB.prepare(
        `SELECT
          (SELECT COUNT(*) FROM codes) AS codes,
          (SELECT COUNT(*) FROM codes WHERE status = 'revoked') AS revoked,
          (SELECT COUNT(*) FROM codes WHERE email IS NULL) AS unlinked,
          (SELECT COUNT(DISTINCT code) FROM devices) AS activated,
          (SELECT COUNT(*) FROM devices WHERE signed_out_at IS NULL) AS devices,
          (SELECT COUNT(*) FROM orders) AS orders,
          (SELECT COALESCE(SUM(total), 0) FROM orders) AS revenue`,
      ).first();
      return json({ ok: true, stats: s, settings: await getSettings(env) });
    }
    case "GET /admin/api/codes": {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const status = url.searchParams.get("status") ?? "";
      const where: string[] = [];
      const args: unknown[] = [];
      if (q) {
        where.push("(c.code LIKE ? OR c.email LIKE ? OR o.buyer_name LIKE ? OR o.buyer_email LIKE ? OR c.note LIKE ? OR o.buyer_phone LIKE ?)");
        const like = `%${q.replace(/[%_]/g, "")}%`;
        args.push(like.toUpperCase(), like, like, like, like, like);
      }
      if (status === "revoked") where.push("c.status = 'revoked'");
      if (status === "unlinked") where.push("c.email IS NULL AND c.status = 'active'");
      if (status === "unused") where.push("NOT EXISTS (SELECT 1 FROM devices d WHERE d.code = c.code) AND c.status = 'active'");
      if (status === "in_use") where.push("EXISTS (SELECT 1 FROM devices d WHERE d.code = c.code AND d.signed_out_at IS NULL)");
      const sql = `SELECT c.code, c.email, c.status, c.note, c.created_at, c.order_id, o.buyer_name, o.qty,
          (SELECT COUNT(*) FROM devices d WHERE d.code = c.code AND d.signed_out_at IS NULL) AS devices,
          (SELECT MAX(last_seen) FROM devices d WHERE d.code = c.code) AS last_seen
        FROM codes c LEFT JOIN orders o ON o.id = c.order_id
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY c.created_at DESC, c.code LIMIT 500`;
      const r = await env.DB.prepare(sql).bind(...args).all();
      return json({ ok: true, codes: r.results });
    }
    case "GET /admin/api/code": {
      const code = normaliseCode(url.searchParams.get("code") ?? "");
      if (!code) return fail("bad_request");
      const c = await env.DB.prepare("SELECT * FROM codes WHERE code = ?").bind(code).first<{ order_id: number | null }>();
      if (!c) return fail("not_found", 404);
      const [order, devices, events] = await Promise.all([
        c.order_id ? env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(c.order_id).first() : null,
        env.DB.prepare("SELECT id, name, app_version, first_seen, last_seen, signed_out_at, signed_out_by FROM devices WHERE code = ? ORDER BY first_seen DESC").bind(code).all().then((r) => r.results),
        env.DB.prepare("SELECT ts, kind, detail FROM events WHERE code = ? ORDER BY id DESC LIMIT 100").bind(code).all().then((r) => r.results),
      ]);
      return json({ ok: true, code: c, order, devices, events });
    }
    case "GET /admin/api/orders": {
      const r = await env.DB.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 500").all();
      return json({ ok: true, orders: r.results });
    }
    case "GET /admin/api/events": {
      const r = await env.DB.prepare("SELECT ts, code, kind, detail FROM events ORDER BY id DESC LIMIT 300").all();
      return json({ ok: true, events: r.results });
    }
    case "POST /admin/api/orders": {
      const settings = await getSettings(env);
      const qty = Number(body.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 500) return fail("bad_qty");
      const emailsIn = Array.isArray(body.emails) ? body.emails : [];
      if (emailsIn.length > qty) return fail("too_many_emails");
      const emails: (string | null)[] = [];
      for (let i = 0; i < qty; i++) {
        const raw = str(emailsIn[i], 254);
        if (!raw) {
          emails.push(null);
          continue;
        }
        const e = normaliseEmail(raw);
        if (!e) return fail("bad_email", 400, { index: i, value: raw });
        emails.push(e);
      }
      const unit = body.unit_price == null || body.unit_price === "" ? settings.unit_price : Number(body.unit_price);
      const pctOverride = body.discount_pct == null || body.discount_pct === "" ? null : Number(body.discount_pct);
      if (!Number.isInteger(unit) || unit < 0 || unit > 100_000_000) return fail("bad_price");
      if (pctOverride !== null && !(pctOverride >= 0 && pctOverride < 100)) return fail("bad_discount");
      const price = priceFor(qty, unit, settings.tiers, pctOverride);
      const ts = now();
      const order = await env.DB.prepare(
        "INSERT INTO orders (buyer_name, buyer_email, buyer_phone, qty, unit_price, discount_pct, total, paid_via, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
      )
        .bind(str(body.buyer_name, 120) || null, normaliseEmail(str(body.buyer_email, 254)) || null, str(body.buyer_phone, 40) || null, qty, unit, price.pct, price.total, str(body.paid_via, 60) || null, str(body.note, 500) || null, ts)
        .first<{ id: number }>();
      const codes: { code: string; email: string | null }[] = [];
      const stmts: D1PreparedStatement[] = [];
      for (const email of emails) {
        const code = randomCode();
        codes.push({ code, email });
        stmts.push(env.DB.prepare("INSERT INTO codes (code, order_id, email, status, created_at, bound_at) VALUES (?, ?, ?, 'active', ?, ?)").bind(code, order!.id, email, ts, email ? ts : null));
      }
      stmts.push(env.DB.prepare("INSERT INTO events (ts, code, kind, detail) VALUES (?, NULL, 'order', ?)").bind(ts, JSON.stringify({ order: order!.id, qty, total: price.total })));
      await env.DB.batch(stmts);
      return json({ ok: true, order_id: order!.id, codes, price, download_url: settings.download_url });
    }
    case "POST /admin/api/code/update": {
      const code = normaliseCode(str(body.code, 64));
      if (!code) return fail("bad_request");
      const sets: string[] = [];
      const args: unknown[] = [];
      if ("email" in body) {
        const raw = str(body.email, 254);
        const e = raw ? normaliseEmail(raw) : null;
        if (raw && !e) return fail("bad_email");
        sets.push("email = ?", "bound_at = ?");
        args.push(e, e ? now() : null);
      }
      if ("note" in body) {
        sets.push("note = ?");
        args.push(str(body.note, 500) || null);
      }
      if ("status" in body) {
        const s = body.status === "revoked" ? "revoked" : "active";
        sets.push("status = ?", "revoked_at = ?");
        args.push(s, s === "revoked" ? now() : null);
      }
      if (!sets.length) return fail("bad_request");
      const r = await env.DB.prepare(`UPDATE codes SET ${sets.join(", ")} WHERE code = ?`).bind(...args, code).run();
      if (!r.meta.changes) return fail("not_found", 404);
      await log(env, code, "admin_update", body);
      return json({ ok: true });
    }
    case "POST /admin/api/device/remove": {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return fail("bad_request");
      const d = await env.DB.prepare("UPDATE devices SET signed_out_at = ?, signed_out_by = 'admin' WHERE id = ? AND signed_out_at IS NULL RETURNING code")
        .bind(now(), id)
        .first<{ code: string }>();
      if (!d) return fail("not_found", 404);
      await log(env, d.code, "signed_out", { by: "admin", device_row: id });
      return json({ ok: true });
    }
    case "POST /admin/api/settings": {
      const cur = await getSettings(env);
      const unit = body.unit_price == null ? cur.unit_price : Number(body.unit_price);
      const tiers = body.tiers == null ? cur.tiers : cleanTiers(body.tiers);
      const download_url = body.download_url == null ? cur.download_url : str(body.download_url, 300);
      if (!Number.isInteger(unit) || unit < 0 || !tiers) return fail("bad_request");
      if (download_url && !/^https:\/\//.test(download_url)) return fail("bad_url");
      const next = { unit_price: unit, tiers, download_url };
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('pricing', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(next)).run();
      await log(env, null, "settings", next);
      return json({ ok: true, settings: next });
    }
    case "GET /admin/api/export.csv": {
      const r = await env.DB.prepare(
        `SELECT c.code, c.email, c.status, c.note, c.created_at, o.id AS order_id, o.buyer_name, o.buyer_email, o.buyer_phone, o.paid_via,
          (SELECT COUNT(*) FROM devices d WHERE d.code = c.code AND d.signed_out_at IS NULL) AS active_devices
         FROM codes c LEFT JOIN orders o ON o.id = c.order_id ORDER BY c.created_at`,
      ).all<Record<string, unknown>>();
      const cols = ["code", "email", "status", "note", "created_at", "order_id", "buyer_name", "buyer_email", "buyer_phone", "paid_via", "active_devices"];
      const cell = (v: unknown) => {
        let s = v == null ? "" : String(v);
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // no formula injection when opened in Excel
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = "\uFEFF" + [cols.join(","), ...r.results.map((row) => cols.map((c) => cell(c === "created_at" ? new Date(Number(row[c]) * 1000).toISOString() : row[c])).join(","))].join("\r\n");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="noor-licences.csv"', ...SEC_HEADERS } });
    }
  }
  return fail("not_found", 404);
}

// ---------- router ----------

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/admin") {
        return new Response(ADMIN_HTML, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            "x-frame-options": "DENY",
            ...SEC_HEADERS,
          },
        });
      }
      if (path === "/admin/app.js") return new Response(ADMIN_JS, { headers: { "content-type": "text/javascript; charset=utf-8", ...SEC_HEADERS } });
      if (path.startsWith("/admin/api/")) return await adminRoute(env, req, path);
      if (path === "/" || path === "/health") return json({ ok: true, service: "noor-licence" });
      if (req.method !== "POST") return fail("not_found", 404);
      const body = await readJson(req);
      if (!body) return fail("bad_request");
      switch (path) {
        case "/api/activate": return await apiActivate(env, body);
        case "/api/refresh": return await apiRefresh(env, body);
        case "/api/signout": return await apiSignout(env, body);
        case "/api/release": return await apiRelease(env, body);
      }
      return fail("not_found", 404);
    } catch (e) {
      console.error(e);
      return fail("server_error", 500);
    }
  },
} satisfies ExportedHandler<Env>;
