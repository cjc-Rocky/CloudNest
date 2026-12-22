import { createCipheriv } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  calcMcloudSign,
  decodeQrSuccess,
  maskAccount,
  parseAuthorization,
  signHeader,
} from '../src/main/cloud/protocol';

describe('mcloud request signing', () => {
  it('matches a fixed regression vector', () => {
    const body = JSON.stringify({ clientCode: '10701', type: 1 });
    expect(calcMcloudSign(body, '2026-12-21 01:00:00', 'AbCdEfGhIjKlMnOp')).toBe(
      '08690E7B531AAD2BC34A83B6BBD7CA9D',
    );
  });

  it('creates fresh three-part signature headers', () => {
    const first = signHeader('{"a":1}', new Date(2026, 11, 21, 1, 2, 3));
    const second = signHeader('{"a":1}', new Date(2026, 11, 21, 1, 2, 3));
    const parts = first.split(',');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('2026-12-21 01:02:03');
    expect(parts[2]).toMatch(/^[0-9A-F]{32}$/);
    expect(first).not.toBe(second);
  });
});

describe('authorization credentials', () => {
  const token = 'abc|def|ghi|1893456000000';
  const authorization = Buffer.from(`pc:13800138000:${token}`, 'utf8').toString('base64');

  it('decodes account, token and expiry from base64', () => {
    const parsed = parseAuthorization(authorization);
    expect(parsed.account).toBe('13800138000');
    expect(parsed.tokenPart).toBe(token);
    expect(parsed.expiration).toBe(1893456000000);
  });

  it('accepts a leading Basic prefix and rejects malformed values', () => {
    expect(parseAuthorization(`Basic ${authorization}`).account).toBe('13800138000');
    expect(() => parseAuthorization('not-base64!')).toThrow();
    expect(() => parseAuthorization(Buffer.from('pc:onlyonepart').toString('base64'))).toThrow();
    expect(() => parseAuthorization('')).toThrow();
    expect(() => parseAuthorization('A'.repeat(70_000))).toThrow();
  });

  it('masks phone numbers and emails for display', () => {
    expect(maskAccount('13800138000')).toBe('138****8000');
    expect(maskAccount('someone@example.com')).toBe('so***@example.com');
    expect(maskAccount('abcd')).toBe('a***');
  });
});

describe('QR login credential decoding', () => {
  it('decrypts the official hex payload into an authorization value', () => {
    const inner = JSON.stringify({
      account: '13800138000',
      authToken: 'token|one|two|1893456000000',
      userDomainId: 'domain-1',
    });
    const cipher = createCipheriv('aes-128-ecb', Buffer.from('qPqDw263XgFgL3u8', 'utf8'), null);
    const hex = Buffer.concat([cipher.update(inner, 'utf8'), cipher.final()]).toString('hex');
    const decoded = decodeQrSuccess({ success: true, data: hex });
    expect(decoded?.account).toBe('13800138000');
    expect(decoded?.userDomainId).toBe('domain-1');
    const value = Buffer.from(decoded!.authorization, 'base64').toString('utf8');
    expect(value).toBe('pc:13800138000:token|one|two|1893456000000');
  });

  it('also accepts an already-decoded object envelope', () => {
    const decoded = decodeQrSuccess({
      success: true,
      data: { account: '13800138000', authToken: 'Basic pc:abc', userDomainId: 'ud' },
    });
    expect(Buffer.from(decoded!.authorization, 'base64').toString('utf8')).toBe('pc:13800138000:abc');
    expect(decodeQrSuccess({ success: true, data: 'broken' })).toBeNull();
    expect(decodeQrSuccess({ success: true, data: { account: '', authToken: '' } })).toBeNull();
  });
});
