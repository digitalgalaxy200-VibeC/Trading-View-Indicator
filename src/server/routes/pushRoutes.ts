import { Router } from 'express';
import { pushRepository } from '../../db/pushRepository';
import { pushPublicKey, sendPush } from '../../notification/pushSender';

/** Mounted behind the journal password: only the owner can add devices or send a test. */
export const pushRoutes = Router();

const list = () => pushRepository.all().map(s => ({ endpoint: s.endpoint, label: s.label, created_at: s.created_at, last_ok: s.last_ok, fails: s.fails }));

pushRoutes.get('/', (_req, res) => { res.json({ publicKey: pushPublicKey(), devices: list() }); });

pushRoutes.post('/subscribe', (req, res) => {
  const sub = req.body?.subscription;
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth)
    return void res.status(400).json({ error: 'This browser sent an incomplete subscription. Try again.' });
  pushRepository.add(sub.endpoint, { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, typeof req.body.label === 'string' ? req.body.label : '');
  res.json({ success: true, devices: list() });
});

pushRoutes.post('/unsubscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') pushRepository.remove(req.body.endpoint);
  res.json({ success: true, devices: list() });
});

pushRoutes.post('/test', async (_req, res) => {
  const n = await sendPush({ title: 'Test alert: phone alerts work', body: 'This is how [2/2], Look now and price alerts will arrive.', url: '/', tag: 'test' });
  res.json({ success: n > 0, sent: n, devices: list() });
});
