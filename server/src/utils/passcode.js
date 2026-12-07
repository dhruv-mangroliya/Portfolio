// Money / The Secret passcode: only an HMAC of the digits is stored (User.lockHash), never the digits.
import crypto from 'node:crypto';
import { config } from '../config/env.js';

export const lockHashOf = (code) => crypto.createHmac('sha256', config.auth.jwtSecret).update(`lock:${code}`).digest('hex');

export function passcodeMatches(code, hash) {
  if (!hash) return false;
  const a = Buffer.from(lockHashOf(String(code ?? '')));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

