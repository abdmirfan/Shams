-- Noor licence database (D1). Safe to run again: everything is IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  buyer_name TEXT, buyer_email TEXT, buyer_phone TEXT,
  qty INTEGER NOT NULL, unit_price INTEGER NOT NULL, discount_pct REAL NOT NULL, total INTEGER NOT NULL,
  paid_via TEXT, note TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS codes (
  code TEXT PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  email TEXT,                 -- NULL until linked (bulk codes bind on first activation)
  status TEXT NOT NULL DEFAULT 'active',   -- active | revoked
  note TEXT,
  created_at INTEGER NOT NULL, bound_at INTEGER, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS codes_email ON codes(email);
CREATE INDEX IF NOT EXISTS codes_order ON codes(order_id);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL REFERENCES codes(code),
  device TEXT NOT NULL, name TEXT, app_version TEXT,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  signed_out_at INTEGER, signed_out_by TEXT   -- self | other-device | admin
);
CREATE INDEX IF NOT EXISTS devices_code ON devices(code);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
  code TEXT, kind TEXT NOT NULL, detail TEXT
);
CREATE INDEX IF NOT EXISTS events_code ON events(code);
