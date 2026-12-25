import { Router, Request, Response, NextFunction } from 'express';
import { config, isOnRailway, hasRailwayVolume } from '../../config/env';
import { journalRepository } from '../../db/journalRepository';
import { paperTradeRepository } from '../../db/paperTradeRepository';
import { CHECKS } from '../../engine/checklistHints';
import { journalSummary, MoneyKind, Outcome, tradePnl } from '../../engine/journalStats';
import { positionSize, parseSymbolNumbers } from '../../utils/positionSize';
import { priceAlertRoutes } from './priceAlertRoutes';
import { pushRoutes } from './pushRoutes';
import { cookieHeader, LoginLimiter, makeToken, passwordOk, readCookie, tokenOk } from '../journalAuth';

export const journalRoutes = Router();
const limiter = new LoginLimiter();
const lotRules = { steps: parseSymbolNumbers(config.lotSteps), minLots: parseSymbolNumbers(config.minLots) };
const isHttps = (req: Request) => req.secure || String(req.headers['x-forwarded-proto'] || '').startsWith('https');
const signedIn = (req: Request) => tokenOk(readCookie(req.headers.cookie), config.journalPassword);
const bad = (res: Response, error: string, code = 400) => { res.status(code).json({ error }); };

journalRoutes.get('/status', (req, res) => {
  res.json({ configured: !!config.journalPassword, signedIn: signedIn(req), keptOnRedeploy: !isOnRailway || hasRailwayVolume || !!process.env.DB_PATH });
});

journalRoutes.post('/login', (req, res) => {
  if (!config.journalPassword) return bad(res, 'No journal password is set yet.', 409);
  if (limiter.blocked()) return bad(res, 'Too many wrong tries. Wait 15 minutes, then try again.', 429);
  if (!passwordOk(req.body?.password, config.journalPassword)) { limiter.fail(); return bad(res, 'That password is not right.', 401); }
  res.setHeader('Set-Cookie', cookieHeader(makeToken(config.journalPassword), isHttps(req)));
  res.json({ success: true });
});
journalRoutes.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', cookieHeader('', isHttps(req)));
  res.json({ success: true });
});

// Everything below needs the password.
journalRoutes.use((req: Request, res: Response, next: NextFunction) => signedIn(req) ? next() : bad(res, 'Sign in to your journal first.', 401));

journalRoutes.use('/price-alerts', priceAlertRoutes);
journalRoutes.use('/push', pushRoutes);

journalRoutes.get('/', (_req, res) => {
  const paper = paperTradeRepository.all();
  const trades = journalRepository.trades(), byId = new Map(trades.map(t => [t.setup_id, t])), hints = journalRepository.hints();
  const money = journalRepository.money(), start = journalRepository.start();
  res.json({
    checks: CHECKS,
    start,
    money,
    summary: journalSummary(start ?? 0, money, trades, new Map(paper.map(p => [p.setup_id, p.result2]))),
    signals: paper.map(p => {
      const j = byId.get(p.setup_id);
      return {
        id: p.setup_id, symbol: p.symbol, direction: p.direction, entry: p.entry, stop: p.stop, time: p.entry_time,
        size: positionSize(p.symbol, p.entry, p.stop, config.riskPerTrade, lotRules),
        hints: hints.get(p.setup_id) || [],
        journal: j ? { ...j, pnl: tradePnl(j) } : null,
      };
    }),
  });
});

const amountOf = (v: unknown): number | null => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : null; };
const textOf = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 1000) : '';

journalRoutes.put('/start', (req, res) => {
  const a = amountOf(req.body?.amount);
  if (a === null) return bad(res, 'Enter a starting balance of 0 or more.');
  journalRepository.setStart(a); res.json({ success: true });
});

journalRoutes.post('/money', (req, res) => {
  const a = amountOf(req.body?.amount), kind = req.body?.kind as MoneyKind;
  if (!['made', 'lost', 'deposit', 'withdrawal'].includes(kind)) return bad(res, 'Choose what this money was.');
  if (!a) return bad(res, 'Enter an amount above 0.');
  journalRepository.addMoney(kind, a, textOf(req.body?.reason)); res.json({ success: true });
});
journalRoutes.delete('/money/:id', (req, res) => { journalRepository.removeMoney(Number(req.params.id)); res.json({ success: true }); });

journalRoutes.put('/trade/:id', (req, res) => {
  const signal = paperTradeRepository.get(String(req.params.id)), b = req.body || {};
  if (!signal) return bad(res, 'That signal was not found.', 404);
  if (b.decision !== 'took' && b.decision !== 'skipped') return bad(res, 'Choose Took it or Skipped.');
  const took = b.decision === 'took', risk = took ? amountOf(b.risk) : 0, rr = took ? amountOf(b.rr) : 0;
  if (took && !risk) return bad(res, 'Enter how much you risked, above $0.');
  if (took && !rr) return bad(res, 'Enter your target, above 0R.');
  const outcome: Outcome = took ? b.outcome : 'open';
  if (!['open', 'win', 'loss', 'even'].includes(outcome)) return bad(res, 'Choose how the trade ended.');
  const closed = outcome === 'win' || outcome === 'loss';
  if (closed && b.amount != null && amountOf(b.amount) === null) return bad(res, 'Enter the real amount as a number of 0 or more.');
  journalRepository.saveTrade({
    setup_id: signal.setup_id, symbol: signal.symbol, direction: signal.direction, decision: b.decision,
    checks: took ? CHECKS.map(c => c.id).filter(id => Array.isArray(b.checks) && b.checks.includes(id)) : [],
    risk: risk!, rr: rr!, outcome, amount: closed && b.amount != null ? amountOf(b.amount) : null, note: textOf(b.note),
  });
  res.json({ success: true });
});
journalRoutes.delete('/trade/:id', (req, res) => { journalRepository.removeTrade(String(req.params.id)); res.json({ success: true }); });
