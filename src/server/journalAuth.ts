import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * Password check for the journal. The login cookie is a signed expiry date, so it
 * survives redeploys; changing the password signs every device out.
 */
const DAYS = 90;
export const COOKIE = 'journal';
const sha = (s: string) => createHash('sha256').update(s).digest();
const sign = (password: string, expiry: string) => createHmac('sha256', sha('journal:' + password)).update(expiry).digest('hex');
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export const passwordOk = (given: unknown, password: string) =>
  typeof given === 'string' && !!password && same(sha(given), sha(password));

export function makeToken(password: string, now = Date.now()): string {
  const expiry = String(now + DAYS * 86400000);
  return `${expiry}.${sign(password, expiry)}`;
}

export function tokenOk(token: string | undefined, password: string, now = Date.now()): boolean {
  if (!token || !password) return false;
  const [expiry, mac] = token.split('.');
  return !!mac && Number(expiry) > now && same(Buffer.from(mac), Buffer.from(sign(password, expiry)));
}

export function readCookie(header: string | undefined): string | undefined {
  return header?.split(';').map(c => c.trim()).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
}

export const cookieHeader = (token: string, https: boolean) =>
  `${COOKIE}=${token}; Path=/api/journal; HttpOnly; SameSite=Strict; Max-Age=${token ? DAYS * 86400 : 0}${https ? '; Secure' : ''}`;

/** Slows password guessing: 10 wrong tries, then a 15 minute wait. Devices already signed in are not affected. */
export class LoginLimiter {
  private fails: number[] = [];
  blocked(now = Date.now()): boolean {
    this.fails = this.fails.filter(t => now - t < 15 * 60000);
    return this.fails.length >= 10;
  }
  fail(now = Date.now()): void { this.fails.push(now); }
}
