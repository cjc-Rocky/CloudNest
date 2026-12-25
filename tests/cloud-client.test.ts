import { describe, expect, it, vi } from 'vitest';
import { CloudClient } from '../src/main/cloud/cloud-client';
import type { AuthManager } from '../src/main/cloud/auth-manager';
import { CloudError } from '../src/main/cloud/errors';

class FakeAuth {
  authorization = Buffer.from('pc:13800138000:token|a|b|1893456000000', 'utf8').toString('base64');
  forceCalls = 0;
  invalidated = false;
  epoch = 1;

  getSessionEpoch(): number {
    return this.epoch;
  }

  async ensureFresh(force = false): Promise<string> {
    if (force) this.forceCalls += 1;
    return this.authorization;
  }

  getAuthorization(): string {
    return this.authorization;
  }

  getAccount(): string {
    return '13800138000';
  }

  getUserDomainId(): string {
    return 'domain-1';
  }

  async invalidate(): Promise<void> {
    this.invalidated = true;
  }

  async invalidateIfCurrent(epoch: number): Promise<void> {
    if (epoch === this.epoch) await this.invalidate();
  }
}

type FetchArgs = { url: URL; init?: RequestInit };

function makeFetch(handler: (args: FetchArgs) => Record<string, unknown>) {
  const calls: FetchArgs[] = [];
  const mock = vi.fn(async (input: string, init?: RequestInit) => {
    const args = { url: new URL(input), init };
    calls.push(args);
    return new Response(JSON.stringify(handler(args)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { mock: mock as unknown as typeof fetch, calls, viMock: mock };
}

function clientWith(handler: (args: FetchArgs) => Record<string, unknown>) {
  const auth = new FakeAuth();
  const fake = makeFetch(handler);
  const client = new CloudClient(auth as unknown as AuthManager, fake.mock);
  return { auth, client, ...fake };
}

const routeResponse = {
  success: true,
  data: { routePolicyList: [{ modName: 'personal', httpsUrl: 'https://personal-kd-njs.yun.139.com/hcy/' }] },
};

describe('CloudClient personal cloud requests', () => {
  it('discovers the personal host and parses a thumbnail-bearing listing', async () => {
    const { client, calls } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      if (url.pathname.endsWith('/file/list')) {
        return {
          success: true,
          data: {
            nextPageCursor: 'next-cursor',
            items: [
              { fileId: 'sub-1', name: '精选', type: 'folder', size: 0, createdAt: '', updatedAt: '' },
              {
                fileId: 'img-1',
                name: 'IMG_20261221_160512.jpg',
                type: 'file',
                size: 205123,
                createdAt: '2026-12-21T16:10:00+08:00',
                updatedAt: '2026-12-21T16:12:00+08:00',
                mediaMetaInfo: { takenAt: '2024-05-01T09:30:00+08:00', width: 4032, height: 3024 },
                thumbnailUrls: [
                  { style: 'Small', url: 'https://thumb.example/small.jpg' },
                  { style: 'Large', url: 'https://thumb.example/large.jpg' },
                ],
              },
              {
                fileId: 'video-1',
                name: 'VID_20261220_194512.mp4',
                type: 'file',
                size: 1000000,
                createdAt: '2026-12-20T19:50:00+08:00',
                updatedAt: '2026-12-20T19:50:00+08:00',
              },
              { fileId: 'pdf-1', name: '合同.pdf', type: 'file', size: 40000, createdAt: '', updatedAt: '' },
            ],
          },
        };
      }
      throw new Error(`Unexpected URL ${url.pathname}`);
    });

    const page = await client.listFolderPage('folder-1', '', true);
    expect(page.folders).toEqual([{ id: 'sub-1', name: '精选' }]);
    expect(page.media).toHaveLength(3);
    expect(page.media[0]).toMatchObject({
      id: 'img-1',
      name: 'IMG_20261221_160512.jpg',
      size: 205123,
      thumbSmall: 'https://thumb.example/small.jpg',
      thumbLarge: 'https://thumb.example/large.jpg',
      takenAt: '2024-05-01T09:30:00+08:00',
    });
    expect(page.media[1].thumbSmall).toBeUndefined();
    expect(page.media[1].takenAt).toBeUndefined();
    expect(page.nextCursor).toBe('next-cursor');

    const routeCall = calls[0];
    expect(routeCall.url.pathname).toBe('/user/route/qryRoutePolicy');
    expect(routeCall.url.hostname).toBe('user-njs.yun.139.com');
    expect(String((routeCall.init?.headers as Record<string, string>).authorization)).toMatch(/^Basic /);

    const listCall = calls[1];
    expect(listCall.url.href).toBe('https://personal-kd-njs.yun.139.com/hcy/file/list');
    const listBody = JSON.parse(String(listCall.init?.body)) as Record<string, unknown>;
    expect(listBody.parentFileId).toBe('folder-1');
    expect(listBody.imageThumbnailStyleList).toEqual(['Small', 'Large']);
    expect((listBody.pageInfo as { pageSize: number }).pageSize).toBe(50);
    const headers = listCall.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Basic ${Buffer.from('pc:13800138000:token|a|b|1893456000000').toString('base64')}`);
    expect(headers['mcloud-sign']).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},[A-Za-z0-9]{16},[0-9A-F]{32}$/);
  });

  it('lists all folder-only pages and sorts folder names naturally', async () => {
    const { client, calls } = clientWith(({ url, init }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      const body = JSON.parse(String(init?.body)) as { pageInfo: { pageCursor: string }; parentFileId: string };
      expect(body.parentFileId).toBe('/');
      if (!body.pageInfo.pageCursor) {
        return {
          success: true,
          data: {
            nextPageCursor: 'page-2',
            items: [
              { fileId: 'b', name: '手机 10', type: 'folder' },
              { fileId: 'x', name: 'a.jpg', type: 'file' },
            ],
          },
        };
      }
      return {
        success: true,
        data: { nextPageCursor: '', items: [{ fileId: 'a', name: '手机 2', type: 'folder' }] },
      };
    });
    const folders = await client.listFoldersOnly('');
    expect(folders.map((folder) => folder.name)).toEqual(['手机 2', '手机 10']);
    expect(calls.filter((call) => call.url.pathname.endsWith('/file/list'))).toHaveLength(2);
    expect(JSON.parse(String(calls[1].init?.body)).imageThumbnailStyleList).toBeUndefined();
  });

  it('refreshes the authorization once and replays after an auth rejection', async () => {
    let listAttempts = 0;
    const { client, auth } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      listAttempts += 1;
      if (listAttempts === 1) return { success: false, code: '401', message: '登录已失效，请重新登录' };
      return { success: true, data: { items: [], nextPageCursor: '' } };
    });
    const page = await client.listFolderPage('/', '', false);
    expect(page.media).toEqual([]);
    expect(auth.forceCalls).toBe(1);
    expect(auth.invalidated).toBe(false);
    expect(listAttempts).toBe(2);
  });

  it('invalidates the session after a rejected forced refresh', async () => {
    const { client, auth } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      return { success: false, code: '401', message: '登录已失效' };
    });
    auth.ensureFresh = async (force = false): Promise<string> => {
      if (force) throw new CloudError('登录已过期', { authExpired: true });
      return auth.authorization;
    };
    await expect(client.listFolderPage('/', '', false)).rejects.toMatchObject({ authExpired: true });
    expect(auth.invalidated).toBe(false);
  });

  it('surfaces ordinary upstream errors without logging the user out', async () => {
    const { client, auth } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      return { success: false, code: '500100', message: '系统繁忙', data: { result: { resultDesc: '请稍后再试' } } };
    });
    await expect(client.listFolderPage('/', '', false)).rejects.toThrow('系统繁忙：请稍后再试');
    expect(auth.invalidated).toBe(false);
  });
});

describe('CloudClient account-switch race guards', () => {
  function deferredRequest() {
    const auth = new FakeAuth();
    let release: ((response: Response) => void) | null = null;
    const mock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>((resolve) => {
      release = resolve;
    }));
    const client = new CloudClient(auth as unknown as AuthManager, mock as unknown as typeof fetch);
    const request = (client as unknown as {
      request(url: string, payload: Record<string, unknown>, personal: boolean, retries?: number): Promise<Record<string, unknown>>;
    }).request('https://example.test/old-account-api', {}, false, 2);
    return { auth, client, mock, request, release: (response: Response) => release?.(response) };
  }

  it('discards an old account success response after an account switch', async () => {
    const ctx = deferredRequest();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.mock).toHaveBeenCalledTimes(1);
    ctx.auth.epoch = 2;
    ctx.release(new Response(JSON.stringify({ success: true, data: { items: ['old-account-data'] } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    await expect(ctx.request).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(ctx.auth.invalidated).toBe(false);
    expect(ctx.auth.forceCalls).toBe(0);
    expect(ctx.mock).toHaveBeenCalledTimes(1);
  });

  it('does not refresh, retry or invalidate the new account because an old response failed auth', async () => {
    const ctx = deferredRequest();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ctx.mock).toHaveBeenCalledTimes(1);
    ctx.auth.epoch = 2;
    ctx.release(new Response(JSON.stringify({ success: false, code: '401', message: '认证失败，请重新登录' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    await expect(ctx.request).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(ctx.auth.invalidated).toBe(false);
    expect(ctx.auth.forceCalls).toBe(0);
    expect(ctx.mock).toHaveBeenCalledTimes(1);
  });
});

describe('CloudClient links, quota and host safety', () => {
  it('prefers the signed CDN link only when cdnSwitch is on', async () => {
    let cdnSwitch = false;
    const { client } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      if (url.pathname.endsWith('/file/getDownloadUrl')) {
        return {
          success: true,
          data: { cdnSwitch, cdnUrl: 'https://cdn.example/file?sig=1', url: 'https://origin.example/file?sig=2' },
        };
      }
      throw new Error('unexpected');
    });
    expect(await client.getDownloadUrl('id-1')).toBe('https://origin.example/file?sig=2');
    cdnSwitch = true;
    expect(await client.getDownloadUrl('id-1')).toBe('https://cdn.example/file?sig=1');
  });

  it('falls back to the default host when route discovery returns something unexpected', async () => {
    const { client } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return { success: true, data: { routePolicyList: [] } };
      if (url.pathname.endsWith('/file/list')) return { success: true, data: { items: [], nextPageCursor: '' } };
      throw new Error('unexpected');
    });
    await client.listFolderPage('/', '', false);
    expect(await client.resolveHost()).toBe('https://personal-kd-njs.yun.139.com/hcy');
  });

  it('refuses download links pointing at loopback, private or plain-HTTP targets', async () => {
    for (const url of ['http://cdn.example.com/file', 'https://127.0.0.1/secret', 'https://169.254.169.254/latest/meta-data/', 'file:///C:/Windows/win.ini']) {
      const { client } = clientWith(({ url: requestUrl }) => {
        if (requestUrl.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
        if (requestUrl.pathname.endsWith('/file/getDownloadUrl')) {
          return { success: true, data: { cdnSwitch: false, url, cdnUrl: url } };
        }
        throw new Error('unexpected');
      });
      await expect(client.getDownloadUrl('id-1')).rejects.toThrow('没有返回这个文件的下载地址');
    }
  });

  it('drops unsafe thumbnail URLs while keeping the rest of the file listing', async () => {
    const { client } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      if (url.pathname.endsWith('/file/list')) {
        return {
          success: true,
          data: {
            items: [
              {
                fileId: 'img-1',
                name: 'a.jpg',
                type: 'file',
                thumbnailUrls: [
                  { style: 'Small', url: 'http://127.0.0.1/private.jpg' },
                  { style: 'Large', url: 'https://169.254.169.254/latest/meta-data/' },
                ],
              },
              {
                fileId: 'img-2',
                name: 'b.jpg',
                type: 'file',
                thumbnailUrls: [{ style: 'Small', url: 'https://thumb.example/ok.jpg' }],
              },
            ],
            nextPageCursor: '',
          },
        };
      }
      throw new Error('unexpected');
    });
    const page = await client.listFolderPage('/', '', true);
    expect(page.media.find((item) => item.id === 'img-1')?.thumbSmall).toBeUndefined();
    expect(page.media.find((item) => item.id === 'img-1')?.thumbLarge).toBeUndefined();
    expect(page.media.find((item) => item.id === 'img-2')?.thumbLarge).toBe('https://thumb.example/ok.jpg');
  });

  it('converts quota units from MB to bytes', async () => {
    const { client } = clientWith(({ url }) => {
      if (url.pathname.endsWith('/user/route/qryRoutePolicy')) return routeResponse;
      if (url.pathname.endsWith('/user/disk/quota/detail')) {
        return { success: true, data: { diskSize: 4096, freeDiskSize: 3072 } };
      }
      throw new Error('unexpected');
    });
    const quota = await client.getQuota();
    expect(quota).toEqual({ totalBytes: 4096 * 1024 * 1024, freeBytes: 3072 * 1024 * 1024, usedBytes: 1024 * 1024 * 1024 });
  });
});
