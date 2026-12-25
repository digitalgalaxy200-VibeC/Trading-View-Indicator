import db from './connection';

export interface PushSubRow { endpoint: string; keys: string; label: string; created_at: number; last_ok: number | null; fails: number }

/** Devices that asked for push alerts, and the app's own push keys. */
export const pushRepository = {
  keys(): { public_key: string; private_key: string } | undefined {
    return db.prepare('SELECT public_key, private_key FROM push_keys WHERE id = 1').get() as any;
  },
  saveKeys(publicKey: string, privateKey: string): void {
    db.prepare('INSERT OR IGNORE INTO push_keys (id, public_key, private_key) VALUES (1, ?, ?)').run(publicKey, privateKey);
  },
  add(endpoint: string, keys: object, label: string, now = Date.now()): void {
    db.prepare(`INSERT INTO push_subscriptions (endpoint, keys, label, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET keys = excluded.keys, label = excluded.label, fails = 0`).run(endpoint, JSON.stringify(keys), label.slice(0, 80), now);
  },
  remove(endpoint: string): void { db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint); },
  all(): PushSubRow[] { return db.prepare('SELECT * FROM push_subscriptions ORDER BY created_at').all() as PushSubRow[]; },
  ok(endpoint: string, now = Date.now()): void { db.prepare('UPDATE push_subscriptions SET last_ok = ?, fails = 0 WHERE endpoint = ?').run(now, endpoint); },
  failed(endpoint: string): void { db.prepare('UPDATE push_subscriptions SET fails = fails + 1 WHERE endpoint = ?').run(endpoint); },
};
