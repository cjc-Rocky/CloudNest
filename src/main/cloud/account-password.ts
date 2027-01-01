import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export interface LockPasswordRecord {
  algorithm: 'scrypt';
  salt: string;
  hash: string;
  N: number;
  r: number;
  p: number;
}

export const LOCK_PASSWORD_MIN = 6;
export const LOCK_PASSWORD_MAX = 128;

export function assertLockPassword(password: unknown): asserts password is string {
  if (typeof password !== 'string') throw new Error('请输入解锁密码');
  if (password.length < LOCK_PASSWORD_MIN) throw new Error(`解锁密码至少需要 ${LOCK_PASSWORD_MIN} 个字符`);
  if (password.length > LOCK_PASSWORD_MAX) throw new Error(`解锁密码不能超过 ${LOCK_PASSWORD_MAX} 个字符`);
  if (!password.trim()) throw new Error('解锁密码不能全部是空格');
}

export function hashLockPassword(password: string): LockPasswordRecord {
  assertLockPassword(password);
  const salt = randomBytes(16);
  const N = 16384;
  const r = 8;
  const p = 1;
  const derived = scryptSync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return {
    algorithm: 'scrypt',
    salt: salt.toString('base64'),
    hash: derived.toString('base64'),
    N,
    r,
    p,
  };
}

export function verifyLockPassword(password: string, record: LockPasswordRecord | null | undefined): boolean {
  if (!record || record.algorithm !== 'scrypt') return false;
  if (typeof password !== 'string' || password.length === 0 || password.length > 1024) return false;
  try {
    // Never trust attacker-controlled key-derivation cost parameters from the
    // serialized vault. Only the format this build produces is accepted.
    if (record.N !== 16384 || record.r !== 8 || record.p !== 1) return false;
    const salt = Buffer.from(record.salt, 'base64');
    const expected = Buffer.from(record.hash, 'base64');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const derived = scryptSync(password, salt, expected.length, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
