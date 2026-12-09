CREATE TABLE platform_settings (
  singleton_key TEXT PRIMARY KEY CHECK (singleton_key = 'singleton'),
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE shops (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  station_id TEXT,
  status TEXT NOT NULL,
  agent_state TEXT,
  claimed_by_device_id TEXT,
  claimed_at TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE used_trial_emails (
  email TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE transactions (
  transaction_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  shop_email TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE processed_transaction_ids (
  transaction_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE pending_orders (
  order_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  consumed INTEGER NOT NULL CHECK (consumed IN (0, 1)),
  created_at TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE agent_pairing_codes (
  code TEXT PRIMARY KEY,
  shop_id TEXT REFERENCES shops(id) ON DELETE CASCADE,
  shop_email TEXT,
  expires_at TEXT NOT NULL,
  consumed INTEGER NOT NULL CHECK (consumed IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE TABLE agent_devices (
  device_id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  shop_email TEXT NOT NULL,
  revoked INTEGER CHECK (revoked IN (0, 1) OR revoked IS NULL),
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);

CREATE INDEX shops_email_idx ON shops(email);
CREATE INDEX shops_station_code_idx
  ON shops(json_extract(data_json, '$.shopSettings.stationCode'));
CREATE INDEX shops_slug_idx
  ON shops(json_extract(data_json, '$.shopSettings.shopSlug'));

CREATE INDEX jobs_station_status_idx ON jobs(station_id, status);
CREATE INDEX jobs_agent_claim_idx
  ON jobs(agent_state, claimed_by_device_id, claimed_at);

CREATE INDEX transactions_order_id_idx ON transactions(order_id);
CREATE INDEX transactions_shop_email_idx ON transactions(shop_email);

CREATE INDEX pending_orders_email_consumed_idx
  ON pending_orders(email, consumed);

CREATE INDEX agent_pairing_shop_idx ON agent_pairing_codes(shop_id);
CREATE INDEX agent_pairing_email_idx ON agent_pairing_codes(shop_email);
CREATE INDEX agent_pairing_expiry_idx
  ON agent_pairing_codes(consumed, expires_at);

CREATE INDEX agent_devices_shop_id_idx ON agent_devices(shop_id);
CREATE INDEX agent_devices_shop_email_idx ON agent_devices(shop_email);
CREATE INDEX agent_devices_active_shop_idx
  ON agent_devices(shop_id, revoked);
