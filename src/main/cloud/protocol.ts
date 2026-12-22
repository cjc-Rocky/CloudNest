/**
 * Protocol helpers for the China Mobile Cloud Drive (yun.139.com) web session.
 *
 * The personal cloud has no public OAuth client for individual users. These request shapes
 * follow the web/app client flow as documented by the open-source OpenList 139 driver and
 * dsh-mcloud projects; see THIRD_PARTY_NOTICES.md. They are isolated here so a server-side
 * change is easy to locate.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  constants,
} from 'node:crypto';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const AUTH_KEY = 'UqEZkrjCKfa02pP6jntzFmkzOz86zHUC';
const DATA_KEY = 'qPqDw263XgFgL3u8';
const QR_VERSION = '7.18.3';
const PUBLIC_KEY_URL = 'https://yun.139.com/orchestration/auth-rebuild/key/v1.0/getRsaPublicKey';
const LOGIN_URL = 'https://user-njs.yun.139.com/user/thirdlogin';
const QR_URL_PREFIX = 'https://yun.139.com/w/#/qrcLogin';
const REQUEST_TIMEOUT_MS = 25_000;
export const QR_LIFETIME_MS = 5 * 60 * 1000;
const UNKNOWN_CODE_LIMIT = 3;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function randomString(length = 16): string {
  const bytes = randomBytes(length);
  let result = '';
  for (let index = 0; index < length; index += 1) result += ALPHABET[bytes[index] % ALPHABET.length];
  return result;
}

export function md5Hex(value: string): string {
  return createHash('md5').update(value, 'utf8').digest('hex');
}

export function formatTimestamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Signature required by mcloud read and login endpoints. It covers the exact JSON string sent. */
export function calcMcloudSign(bodyString: string, timestamp: string, randomValue: string): string {
  const encoded = encodeURIComponent(bodyString);
  const sorted = [...encoded].sort().join('');
  const b64 = Buffer.from(sorted, 'utf8').toString('base64');
  return md5Hex(md5Hex(b64) + md5Hex(`${timestamp}:${randomValue}`)).toUpperCase();
}

export function signHeader(bodyString: string, at: Date = new Date()): string {
  const timestamp = formatTimestamp(at);
  const randomValue = randomString(16);
  return `${timestamp},${randomValue},${calcMcloudSign(bodyString, timestamp, randomValue)}`;
}

function qrBaseHeaders(): Record<string, string> {
  return {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json;charset=UTF-8',
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'mcloud-channel': '1000101',
    'mcloud-client': '10701',
    'mcloud-version': QR_VERSION,
    'x-huawei-channelsrc': '10000034',
    'x-inner-ntwk': '2',
    'x-m4c-caller': 'PC',
    'x-m4c-src': '10002',
    'x-svctype': '1',
    'mcloud-route': '001',
    caller: 'web',
    'cms-device': 'default',
    origin: 'https://yun.139.com',
    referer: 'https://yun.139.com/',
    'inner-hcy-router-https': '1',
    'x-yun-api-version': 'v1',
    'x-yun-app-channel': '10000034',
    'x-yun-channel-source': '10000034',
    'x-yun-module-type': '100',
    'x-yun-svc-type': '1',
  };
}

function deviceInfo(deviceId: string): string {
  return `||9|${QR_VERSION}|edge||${deviceId}||windows 10||zh-CN|||`;
}

function clientInfo(deviceId: string): string {
  return `${deviceInfo(deviceId)}ZWRnZQ==||`;
}

function aesCbcEncrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
}

function aesCbcDecrypt(text: string, key: Buffer): string {
  const raw = Buffer.from(text.trim(), 'base64');
  if (raw.length < 32) throw new Error('登录响应长度异常');
  const decipher = createDecipheriv('aes-256-cbc', key, raw.subarray(0, 16));
  return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
}

function aesEcbDecryptHex(text: string): string {
  const decipher = createDecipheriv('aes-128-ecb', Buffer.from(DATA_KEY, 'utf8'), null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(Buffer.from(text, 'hex')), decipher.final()]).toString('utf8');
}

function parseEnvelope(text: string): Record<string, unknown> | null {
  try {
    const value = text.trim();
    if (value.startsWith('{')) return JSON.parse(value) as Record<string, unknown>;
    return JSON.parse(aesCbcDecrypt(value, Buffer.from(AUTH_KEY, 'utf8'))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface DecodedQrCredential {
  authorization: string;
  account: string;
  userDomainId: string;
}

export function decodeQrSuccess(doc: Record<string, unknown>): DecodedQrCredential | null {
  const data = doc.data;
  if (!data) return null;
  let inner: Record<string, unknown> | null = null;
  if (typeof data === 'string') {
    try {
      inner = JSON.parse(aesEcbDecryptHex(data)) as Record<string, unknown>;
    } catch {
      inner = null;
    }
  } else if (typeof data === 'object') {
    inner = data as Record<string, unknown>;
  }
  if (!inner) return null;
  const account = String(inner.account ?? inner.simplifyAccount ?? inner.userName ?? inner.msisdn ?? '');
  const token = String(inner.authToken ?? inner.token ?? inner.authorization ?? '')
    .replace(/^Basic\s+/i, '')
    .replace(/^pc:/, '');
  if (!account || !token) return null;
  return {
    authorization: Buffer.from(`pc:${account}:${token}`, 'utf8').toString('base64'),
    account,
    userDomainId: String(inner.userDomainId ?? inner.udId ?? ''),
  };
}

export interface QrPollResult {
  state: 'waiting' | 'scanned' | 'expired' | 'cancelled' | 'error' | 'done';
  message: string;
  credential?: DecodedQrCredential;
}

export interface QrSession {
  content: string;
  createdAt: number;
  expiresAt: number;
  poll(): Promise<QrPollResult>;
  dispose(): void;
}

function stateFromCode(code: unknown, message: unknown, unknownStreak: number): QrPollResult & { unknown?: boolean; streak?: number } {
  const value = String(code ?? '');
  if (value === '200059548') return { state: 'scanned', message: '已扫码，请在手机上点「确认登录」' };
  if (value === '200059542') return { state: 'expired', message: '二维码已过期，请刷新' };
  if (value === '200059549') return { state: 'cancelled', message: '已在手机上取消登录' };
  if (['200059543', '200059545', '200059546', '200059547'].includes(value)) {
    return { state: 'error', message: '扫码登录失败，请刷新二维码重试' };
  }
  if (value === '200059541') return { state: 'waiting', message: '使用中国移动云盘 App 扫一扫' };
  const streak = unknownStreak + 1;
  if (streak >= UNKNOWN_CODE_LIMIT) return { state: 'error', message: '扫码登录没有成功，请刷新二维码重试' };
  return {
    state: 'waiting',
    message: typeof message === 'string' && message ? message : '使用中国移动云盘 App 扫一扫',
    unknown: true,
    streak,
  };
}

/**
 * Creates one QR login session. The QR is scanned by the official China Mobile Cloud Drive
 * app; the session key never leaves the main process.
 */
export async function createQrSession(fetchImpl: FetchLike = fetch): Promise<QrSession> {
  const deviceId = randomBytes(16).toString('hex');
  const sid = randomString(16);
  const keyBody = JSON.stringify({ clientCode: '10701', type: 1 });
  const keyResponse = await fetchImpl(PUBLIC_KEY_URL, {
    method: 'POST',
    headers: {
      ...qrBaseHeaders(),
      'x-deviceinfo': deviceInfo(deviceId),
      'x-yun-client-info': clientInfo(deviceId),
      'mcloud-skey': '',
      'mcloud-sign': signHeader(keyBody),
    },
    body: keyBody,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!keyResponse.ok) throw new Error(`获取登录公钥失败（HTTP ${keyResponse.status}）`);
  const keyDocument = (await keyResponse.json().catch(() => null)) as { data?: { publicKey?: string } } | null;
  const publicKeyValue = keyDocument?.data?.publicKey ?? '';
  if (!publicKeyValue) throw new Error('暂时无法连接中国移动云盘登录服务，请稍后重试');

  let aesKey = randomString(16);
  let skey = '';
  let closed = false;
  let settled = false;
  let unknownStreak = 0;
  let pem: string;
  try {
    const body = publicKeyValue.match(/.{1,64}/g)?.join('\n') ?? publicKeyValue;
    pem = `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
    createPublicKey(pem);
    skey = publicEncrypt({ key: pem, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(aesKey, 'utf8')).toString(
      'base64',
    );
  } catch {
    throw new Error('登录服务公钥格式异常，请稍后再试');
  }

  const content = `${QR_URL_PREFIX}?sID=${sid}&dID=${deviceId}&cType=9`;
  const createdAt = Date.now();
  const expiresAt = createdAt + QR_LIFETIME_MS;

  async function poll(): Promise<QrPollResult> {
    if (closed || !skey || !aesKey) return { state: 'cancelled', message: '本次扫码已结束' };
    if (Date.now() > expiresAt) return { state: 'expired', message: '二维码已过期，请刷新' };
    const payload = {
      msisdn: '',
      random: '',
      dycpwd: sid,
      cpid: 292,
      clienttype: 670,
      version: 'mCloud_4.3.0_536',
      pintype: 21,
      secinfo: createHash('sha1').update(`fetion.com.cn:${sid}`).digest('hex').toUpperCase(),
      loginMode: '0',
      extInfo: {},
    };
    const plain = JSON.stringify(payload);
    let text = '';
    try {
      const response = await fetchImpl(LOGIN_URL, {
        method: 'POST',
        headers: {
          ...qrBaseHeaders(),
          'x-deviceinfo': deviceInfo(deviceId),
          'x-yun-client-info': clientInfo(deviceId),
          'hcy-cool-flag': '1',
          'mcloud-skey': skey,
          'mcloud-sign': signHeader(plain),
        },
        body: aesCbcEncrypt(plain, Buffer.from(AUTH_KEY, 'utf8')),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch {
      return { state: 'waiting', message: '网络有些慢，正在重试…' };
    }
    const doc = parseEnvelope(text);
    if (!doc) return { state: 'waiting', message: '等待手机扫码' };
    if (doc.success === true) {
      const credential = decodeQrSuccess(doc);
      if (!credential) return { state: 'error', message: '登录成功但未能读取凭据，请重新扫码' };
      settled = true;
      skey = '';
      aesKey = '';
      return { state: 'done', message: '登录成功', credential };
    }
    const mapped = stateFromCode(doc.code, doc.message, unknownStreak);
    if (mapped.unknown) unknownStreak = mapped.streak ?? unknownStreak + 1;
    else unknownStreak = 0;
    const { unknown: _unknown, streak: _streak, ...result } = mapped;
    return result;
  }

  return {
    content,
    createdAt,
    expiresAt,
    poll,
    dispose() {
      closed = true;
      skey = '';
      aesKey = '';
      unknownStreak = 0;
    },
    get settled() {
      return settled;
    },
  } as QrSession & { readonly settled: boolean };
}

export interface ParsedAuthorization {
  authorization: string;
  account: string;
  tokenPart: string;
  expiration: number | null;
}

export function parseAuthorization(value: string): ParsedAuthorization {
  if (typeof value !== 'string' || value.length > 65_536) throw new Error('授权凭据格式不正确');
  const cleaned = value.trim().replace(/^Basic\s+/i, '').replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) throw new Error('授权凭据格式不正确');
  const decoded = Buffer.from(cleaned, 'base64').toString('utf8');
  const first = decoded.indexOf(':');
  const second = first < 0 ? -1 : decoded.indexOf(':', first + 1);
  if (first < 0 || second < 0) throw new Error('授权凭据结构不正确');
  const account = decoded.slice(first + 1, second);
  const tokenPart = decoded.slice(second + 1);
  if (!account || !tokenPart) throw new Error('授权凭据内容不完整');
  const fields = tokenPart.split('|');
  const rawExpiration = fields.length >= 4 ? Number(fields[3]) : Number.NaN;
  return {
    authorization: cleaned,
    account,
    tokenPart,
    expiration: Number.isFinite(rawExpiration) && rawExpiration > 0 ? rawExpiration : null,
  };
}

export function maskAccount(account: string): string {
  const digits = account.replace(/\D/g, '');
  if (digits.length === 11 && /^1\d{10}$/.test(digits)) return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  if (account.includes('@')) {
    const [local, domain] = account.split('@');
    return `${local.slice(0, 2)}***@${domain}`;
  }
  if (account.length <= 4) return `${account.slice(0, 1)}***`;
  return `${account.slice(0, 2)}***${account.slice(-2)}`;
}

export function buildPersonalHeaders(bodyString: string, authorization: string): Record<string, string> {
  return {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json;charset=UTF-8',
    authorization: `Basic ${authorization}`,
    'mcloud-channel': '1000101',
    'mcloud-client': '10701',
    'mcloud-sign': signHeader(bodyString),
    'mcloud-version': '7.14.0',
    'x-deviceinfo': '||9|7.14.0|chrome|120.0.0.0|||windows 10||zh-CN|||',
    'x-huawei-channelsrc': '10000034',
    'x-inner-ntwk': '2',
    'x-m4c-caller': 'PC',
    'x-m4c-src': '10002',
    'x-svctype': '1',
    caller: 'web',
    'cms-device': 'default',
    'mcloud-route': '001',
    'x-yun-api-version': 'v1',
    'x-yun-app-channel': '10000034',
    'x-yun-channel-source': '10000034',
    'x-yun-client-info': '||9|7.14.0|chrome|120.0.0.0|||windows 10||zh-CN|||dW5kZWZpbmVk||',
    'x-yun-module-type': '100',
    'x-yun-svc-type': '1',
  };
}

export function buildUserHeaders(bodyString: string, authorization: string): Record<string, string> {
  return {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json;charset=UTF-8',
    authorization: `Basic ${authorization}`,
    'mcloud-channel': '1000101',
    'mcloud-client': '10701',
    'mcloud-sign': signHeader(bodyString),
    'mcloud-version': '7.14.0',
    'x-deviceinfo': '||9|7.14.0|chrome|120.0.0.0|||windows 10||zh-CN|||',
    'x-huawei-channelsrc': '10000034',
    'x-inner-ntwk': '2',
    'x-m4c-caller': 'PC',
    'x-m4c-src': '10002',
    'x-svctype': '1',
    'cms-device': 'default',
    origin: 'https://yun.139.com',
    referer: 'https://yun.139.com/w/',
    'inner-hcy-router-https': '1',
  };
}

export const AUTH_HTTP = {
  USER_HOST: 'https://user-njs.yun.139.com',
  FALLBACK_PERSONAL_HOST: 'https://personal-kd-njs.yun.139.com/hcy',
  REFRESH_URL: 'https://aas.caiyun.feixin.10086.cn:443/tellin/authTokenRefresh.do',
} as const;
