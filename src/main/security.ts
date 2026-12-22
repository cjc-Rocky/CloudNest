/**
 * Small, dependency-free validation helpers used on data that crosses trust boundaries:
 * URLs returned by the cloud, filenames chosen by the cloud/account, and IPC input.
 */
import { isIP } from 'node:net';
import { extensionOf } from '../shared/media';

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.intranet',
  '.corp',
  '.home',
  '.home.arpa',
  '.lan',
];

function isPrivateOrReservedIPv4(host: string): boolean {
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

/**
 * HTTPS-only public-network URL policy for the two kinds of remote URLs the app consumes:
 * thumbnail URLs and pre-signed download URLs returned by China Mobile Cloud Drive.
 *
 * This blocks obvious SSRF targets (loopback, RFC1918, link-local/metadata, CGNAT and
 * intranet-only names). It deliberately does not allow plain HTTP, URL credentials,
 * IPv6 literals, or single-label hostnames. The caller must validate every redirect hop
 * as well (see safeFetch / MediaService.serveOriginal).
 */
export function safeRemoteUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 8192) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  let host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  // WHATWG URL keeps brackets around IPv6 literals in .hostname.
  if (host.startsWith('[') || host.endsWith(']') || host.includes(':')) return null;
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  const family = isIP(host);
  if (family === 4 && isPrivateOrReservedIPv4(host)) return null;
  if (family === 6) return null;
  if (family === 0 && !host.includes('.')) return null;
  return parsed.href;
}

/** Resolve one redirect hop and re-apply the same public-HTTPS policy to its target. */
export function safeRedirectTarget(base: string, location: string | null): string | null {
  if (!location) return null;
  try {
    return safeRemoteUrl(new URL(location, base).href);
  } catch {
    return null;
  }
}

/**
 * Filenames supplied by a cloud account must stay inside the directory chosen by the
 * user and must be valid on Windows. This only makes the default path safe; the save
 * dialog still lets the user pick any final location.
 */
export function sanitizeFilename(name: string): string {
  let cleaned = String(name ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!cleaned) return '未命名文件';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(cleaned)) cleaned = `_${cleaned}`;
  if (cleaned.length <= 180) return cleaned;
  const ext = extensionOf(cleaned);
  const extPart = ext ? `.${ext}` : '';
  return `${cleaned.slice(0, 180 - extPart.length)}${extPart}`;
}

/** Only a short ASCII extension is ever appended to a temporary file opened via shell.openPath. */
export function safeTempExtension(name: string): string {
  const ext = extensionOf(name);
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : 'bin';
}
