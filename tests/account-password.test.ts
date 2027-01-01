import { describe, expect, it } from 'vitest';
import {
  assertLockPassword,
  hashLockPassword,
  verifyLockPassword,
} from '../src/main/cloud/account-password';

describe('account lock passwords', () => {
  it('rejects passwords that are too short or only whitespace', () => {
    expect(() => assertLockPassword('12345')).toThrow('至少');
    expect(() => assertLockPassword('      ')).toThrow('空格');
    expect(() => assertLockPassword('123456')).not.toThrow();
  });

  it('stores a salted scrypt hash, never the password itself', () => {
    const record = hashLockPassword('cloudnest-secret');
    expect(record.algorithm).toBe('scrypt');
    expect(record.N).toBe(16384);
    expect(JSON.stringify(record)).not.toContain('cloudnest-secret');
    expect(verifyLockPassword('cloudnest-secret', record)).toBe(true);
    expect(verifyLockPassword('cloudnest-secreT', record)).toBe(false);
    expect(verifyLockPassword('', record)).toBe(false);
  });

  it('uses a different salt for the same password and rejects malformed records', () => {
    const first = hashLockPassword('same-password');
    const second = hashLockPassword('same-password');
    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);
    expect(verifyLockPassword('same-password', first)).toBe(true);
    expect(verifyLockPassword('same-password', { ...first, hash: 'bm90LWEtaGFzaA==' })).toBe(false);
    expect(verifyLockPassword('same-password', null)).toBe(false);
  });

  it('rejects altered scrypt cost parameters or abnormal salt/hash lengths', () => {
    const record = hashLockPassword('cloudnest-secret');
    expect(verifyLockPassword('cloudnest-secret', { ...record, N: 32768 })).toBe(false);
    expect(verifyLockPassword('cloudnest-secret', { ...record, r: 16 })).toBe(false);
    expect(verifyLockPassword('cloudnest-secret', { ...record, p: 2 })).toBe(false);
    expect(verifyLockPassword('cloudnest-secret', { ...record, salt: 'AAAA' })).toBe(false);
    expect(verifyLockPassword('cloudnest-secret', { ...record, hash: record.hash.slice(0, 20) })).toBe(false);
  });
});
