import webpush from 'web-push';
import { config } from '../config/env';
import { pushRepository } from '../db/pushRepository';

// Push alerts to phones and computers that turned them on (Android Chrome, desktop Chrome/Edge/Firefox).
// Keys are generated once and saved in the database, so there is nothing to set in Railway.
// Sending never throws: a failed push must never stop an email or the strategy.

export interface PushMessage {
  title: string;
  body: string;
  url: string;      // opened when the notification is tapped
  tag: string;      // same tag replaces the older notification
}

let ready = false;
function init(): string {
  let k = pushRepository.keys();
  if (!k) {
    const g = webpush.generateVAPIDKeys();
    pushRepository.saveKeys(g.publicKey, g.privateKey);
    k = pushRepository.keys()!;
  }
  if (!ready) {
    // Contact for the push services: the dashboard address (an https link), never an email address.
    const subject = /^https:\/\//.test(config.dashboardUrl) ? config.dashboardUrl : 'https://example.invalid';
    webpush.setVapidDetails(subject, k.public_key, k.private_key);
    ready = true;
  }
  return k.public_key;
}

export const pushPublicKey = (): string => init();

/** Sends to every saved device. Returns how many got it. Devices that are gone are removed. */
export async function sendPush(m: PushMessage): Promise<number> {
  try {
    init();
    const subs = pushRepository.all();
    const payload = JSON.stringify(m);
    const results = await Promise.all(subs.map(async s => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, payload, { TTL: 3600, urgency: 'high' });
        pushRepository.ok(s.endpoint);
        return 1;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) pushRepository.remove(s.endpoint); // turned off or uninstalled
        else { pushRepository.failed(s.endpoint); console.error('Push failed:', e?.statusCode || '', e?.body || e?.message); }
        return 0;
      }
    }));
    return results.reduce((a: number, b: number) => a + b, 0);
  } catch (e: any) {
    console.error('Push error:', e.message);
    return 0;
  }
}
