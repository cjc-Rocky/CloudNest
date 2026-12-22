import { describe, expect, it } from 'vitest';
import {
  safeRedirectTarget,
  safeRemoteUrl,
  safeTempExtension,
  sanitizeFilename,
} from '../src/main/security';

describe('remote URL policy (SSRF and scheme hardening)', () => {
  it('accepts ordinary public HTTPS URLs, including ports, paths and queries', () => {
    expect(safeRemoteUrl('https://cdn.example.com/path/image.jpg?sign=abc%2B1')).toBe(
      'https://cdn.example.com/path/image.jpg?sign=abc%2B1',
    );
    expect(safeRemoteUrl('  https://thumb.example.com:8443/a.webp  ')).toBe('https://thumb.example.com:8443/a.webp');
    expect(safeRemoteUrl('HTTPS://CDN.EXAMPLE.COM/a.jpg')).toBe('https://cdn.example.com/a.jpg');
  });

  it.each([
    ['plain HTTP', 'http://cdn.example.com/a.jpg'],
    ['file URL', 'file:///C:/Windows/win.ini'],
    ['data URL', 'data:image/png;base64,AAAA'],
    ['javascript URL', 'javascript:alert(1)'],
    ['FTP URL', 'ftp://cdn.example.com/a.jpg'],
    ['embedded credentials', 'https://user:pass@cdn.example.com/a.jpg'],
    ['loopback', 'https://127.0.0.1/a.jpg'],
    ['localhost name', 'https://localhost/a.jpg'],
    ['localhost subdomain', 'https://x.localhost/a.jpg'],
    ['private 10/8', 'https://10.1.2.3/a.jpg'],
    ['private 172.16/12', 'https://172.20.1.1/a.jpg'],
    ['private 192.168/16', 'https://192.168.1.1/a.jpg'],
    ['link-local metadata', 'https://169.254.169.254/latest/meta-data/'],
    ['CGNAT', 'https://100.64.0.1/a.jpg'],
    ['unspecified', 'https://0.0.0.0/a.jpg'],
    ['multicast', 'https://224.0.0.1/a.jpg'],
    ['IPv6 loopback literal', 'https://[::1]/a.jpg'],
    ['IPv6 mapped loopback literal', 'https://[::ffff:127.0.0.1]/a.jpg'],
    ['IPv6 ULA literal', 'https://[fd00::1]/a.jpg'],
    ['internal suffix', 'https://printer.internal/a.jpg'],
    ['mDNS suffix', 'https://nas.local/a.jpg'],
    ['single-label intranet host', 'https://intranet/a.jpg'],
    ['malformed authority', 'https://?x=1'],
    ['huge URL', `https://cdn.example.com/${'a'.repeat(9000)}`],
  ])('rejects %s', (_label, value) => {
    expect(safeRemoteUrl(value)).toBeNull();
  });

  it('rejects non-string values and garbage', () => {
    for (const value of [null, undefined, 42, {}, [], '', 'not a url', '//cdn.example.com/a.jpg']) {
      expect(safeRemoteUrl(value)).toBeNull();
    }
  });

  it('revalidates every redirect hop instead of trusting a redirect to an internal target', () => {
    const base = 'https://cdn.example.com/dir/start.jpg';
    expect(safeRedirectTarget(base, 'next.jpg?sig=1')).toBe('https://cdn.example.com/dir/next.jpg?sig=1');
    expect(safeRedirectTarget(base, '/other/file.jpg')).toBe('https://cdn.example.com/other/file.jpg');
    expect(safeRedirectTarget(base, 'https://cdn.example.com/abs.jpg')).toBe('https://cdn.example.com/abs.jpg');
    expect(safeRedirectTarget(base, 'http://169.254.169.254/latest/meta-data/')).toBeNull();
    expect(safeRedirectTarget(base, 'https://127.0.0.1/admin')).toBeNull();
    expect(safeRedirectTarget(base, 'https://localhost/secret')).toBeNull();
    expect(safeRedirectTarget(base, 'javascript:alert(1)')).toBeNull();
    expect(safeRedirectTarget(base, 'http://cdn.example.com/downgrade.jpg')).toBeNull();
    expect(safeRedirectTarget(base, null)).toBeNull();
    expect(safeRedirectTarget(base, '')).toBeNull();
  });
});

describe('download filename sanitisation', () => {
  it('keeps ordinary Chinese and English names intact', () => {
    expect(sanitizeFilename('IMG_20261221_160512.jpg')).toBe('IMG_20261221_160512.jpg');
    expect(sanitizeFilename('生日那天的光.png')).toBe('生日那天的光.png');
  });

  it('neutralises path traversal, Windows separators and stream characters', () => {
    const names = ['../../secret.txt', '..\\..\\Windows\\system.ini', 'a/b/c.jpg', 'C:\\Users\\me\\a.jpg'];
    for (const name of names) {
      const safe = sanitizeFilename(name);
      expect(safe).not.toContain('/');
      expect(safe).not.toContain('\\');
      expect(safe).not.toContain(':');
      expect(safe).not.toContain('..\\');
      expect(safe).not.toContain('../');
    }
    expect(sanitizeFilename('evil.jpg:stream')).toBe('evil.jpg_stream');
  });

  it('strips control and bidirectional-override characters and trims invalid trailing dots/spaces', () => {
    const safe = sanitizeFilename('photo\u0000\u001f\u202e\u2066.txt. . ');
    expect(safe).not.toMatch(/[\u0000-\u001f\u202e\u2066]/);
    expect(safe.endsWith('.')).toBe(false);
    expect(safe.endsWith(' ')).toBe(false);
    expect(sanitizeFilename('...')).toBe('未命名文件');
    expect(sanitizeFilename('')).toBe('未命名文件');
  });

  it('avoids reserved Windows device names', () => {
    for (const name of ['CON', 'con.jpg', 'NUL', 'nul.txt', 'COM1.log', 'LPT9', 'PRN.png', 'AUX']) {
      expect(sanitizeFilename(name)).toBe(`_${name}`);
    }
    expect(sanitizeFilename('CONSOLE.jpg')).toBe('CONSOLE.jpg');
  });

  it('caps long names while preserving a sane extension', () => {
    const long = `${'很长的名字'.repeat(50)}.jpg`;
    const safe = sanitizeFilename(long);
    expect(safe.length).toBeLessThanOrEqual(180);
    expect(safe.endsWith('.jpg')).toBe(true);
  });
});

describe('temporary extension for shell.openPath', () => {
  it('accepts only short alphanumeric extensions and falls back to bin', () => {
    expect(safeTempExtension('photo.JPG')).toBe('jpg');
    expect(safeTempExtension('clip.mp4')).toBe('mp4');
    expect(safeTempExtension('file.a_b')).toBe('bin');
    expect(safeTempExtension('file.verylongext')).toBe('bin');
    expect(safeTempExtension('file.jpg:evil')).toBe('bin');
    expect(safeTempExtension('no-extension')).toBe('bin');
    expect(safeTempExtension('file.')).toBe('bin');
  });
});
