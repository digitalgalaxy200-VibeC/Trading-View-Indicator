import { Router } from 'express';
import { config } from '../../config/env';
import { priceAlertRepository } from '../../db/priceAlertRepository';
import { getManagers } from '../../engine/pipelineState';
import { sideFor } from '../../engine/priceAlertWatcher';

/** Mounted behind the journal password: these send emails, and the dashboard link is public. */
export const priceAlertRoutes = Router();

priceAlertRoutes.get('/', (_req, res) => { res.json({ symbols: config.symbols, alerts: priceAlertRepository.all(), prices: Object.fromEntries([...(getManagers() || [])].map(([s, m]) => [s, m.getLastPrice().price])) }); });

priceAlertRoutes.post('/', (req, res) => {
  const { symbol, price, note, side } = req.body || {};
  if (!config.symbols.includes(symbol)) return void res.status(400).json({ error: 'Choose a pair from the list.' });
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return void res.status(400).json({ error: 'Enter a price above 0.' });
  const now = getManagers()?.get(symbol)?.getLastPrice().price ?? null;
  if (now === null) return void res.status(503).json({ error: `No live price for ${symbol} yet. Try again in a few seconds.` });
  if (price === now) return void res.status(400).json({ error: `${symbol} is at that price right now. Choose a different one.` });
  if (price > now * 2 || price < now / 2) return void res.status(400).json({ error: `That is very far from the price now (${now}). Check for a typing mistake.` });
  // The page's price can be a few seconds old: never quietly set the alert the other way round
  if (side && side !== sideFor(price, now)) return void res.status(409).json({ error: `${symbol} has just moved past that price (now ${now}). Check it and set the alert again.` });
  if (priceAlertRepository.countWaiting() >= 50) return void res.status(400).json({ error: 'You already have 50 alerts waiting. Remove some first.' });
  priceAlertRepository.add(symbol, price, sideFor(price, now), typeof note === 'string' ? note.trim().slice(0, 500) : '');
  res.json({ success: true });
});

priceAlertRoutes.delete('/:id', (req, res) => { priceAlertRepository.remove(Number(req.params.id)); res.json({ success: true }); });
