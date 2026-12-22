export class CloudError extends Error {
  code: string;
  authExpired: boolean;
  retryable: boolean;

  constructor(message: string, options: { code?: string; authExpired?: boolean; retryable?: boolean } = {}) {
    super(message);
    this.name = 'CloudError';
    this.code = options.code ?? '';
    this.authExpired = options.authExpired ?? false;
    this.retryable = options.retryable ?? false;
  }
}

export function isAuthFailureText(text: string, code = ''): boolean {
  if (['401', '10001', '110044', '110040'].includes(String(code))) return true;
  return /认证失败|未登录|登录(?:已|状态)?过期|登录失效|授权(?:已|状态)?过?期|授权失效|重新登录|token.{0,8}(?:失效|过期|无效)|accesstoken/i.test(
    text,
  );
}

export function friendlyNetworkError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out|aborted/i.test(message)) return '连接中国移动云盘超时，请检查网络后重试';
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network/i.test(message)) {
    return '连不上中国移动云盘，请检查网络后重试';
  }
  return '';
}
