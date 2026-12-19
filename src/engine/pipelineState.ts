import { CandleManager } from './candleManager';

// Shared reference so the dashboard API can read live pipeline state
let _managers: Map<string, CandleManager> | null = null;

export function setManagers(m: Map<string, CandleManager>): void {
  _managers = m;
}

export function getManagers(): Map<string, CandleManager> | null {
  return _managers;
}

export interface FeedStatus { connected: boolean; lastMessageAt: number | null; lastError: string | null; connectedAt: number | null }
let _status: () => FeedStatus = () => ({ connected: false, lastMessageAt: null, lastError: null, connectedAt: null });
export const startedAt = Date.now();

export function setStatusProvider(fn: () => FeedStatus): void {
  _status = fn;
}

export function getFeedStatus(): FeedStatus {
  return _status();
}
