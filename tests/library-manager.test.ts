import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthManager } from '../src/main/cloud/auth-manager';
import type { CloudGateway, CloudListPage } from '../src/main/cloud/cloud-client';
import { CloudError } from '../src/main/cloud/errors';
import { LibraryManager } from '../src/main/library-manager';

const thumb = (name: string) => ({
  thumbSmall: `https://thumb.test/${name}/small.jpg`,
  thumbLarge: `https://thumb.test/${name}/large.jpg`,
});

class FakeGateway implements CloudGateway {
  failSub = false;
  listCalls: { parentId: string; cursor: string; withThumbs: boolean }[] = [];

  async resolveHost(): Promise<string> {
    return 'https://fake.test';
  }

  async listFolderPage(parentId: string, cursor: string, withThumbs: boolean): Promise<CloudListPage> {
    this.listCalls.push({ parentId, cursor, withThumbs });
    if (parentId === 'phone') {
      if (cursor === 'page-2') {
        return {
          folders: [],
          media: [
            {
              id: 'p1',
              name: 'IMG_20261221_083015.jpg',
              size: 50,
              createdAt: '',
              updatedAt: '',
              ...thumb('p1'),
            },
            {
              id: 'p3',
              name: 'DSC_0042.JPG',
              size: 80,
              takenAt: '2024-06-15T09:30:00+08:00',
              createdAt: '2024-11-03T10:20:00+08:00',
              updatedAt: '2024-11-03T10:20:00+08:00',
              ...thumb('p3'),
            },
          ],
          nextCursor: null,
        };
      }
      return {
        folders: [{ id: 'sub', name: '2026' }],
        media: [
          { id: 'p1', name: 'IMG_20261221_083015.jpg', size: 50, createdAt: '', updatedAt: '', ...thumb('p1') },
          { id: 'doc', name: '说明.pdf', size: 10, createdAt: '', updatedAt: '' },
        ],
        nextCursor: 'page-2',
      };
    }
    if (parentId === 'sub') {
      if (this.failSub) throw new CloudError('这个文件夹暂时打不开');
      return {
        folders: [],
        media: [
          { id: 'p2', name: 'IMG_20261221_160512.jpg', size: 60, createdAt: '', updatedAt: '', ...thumb('p2') },
          {
            id: 'v1',
            name: 'VID_20261220_194512.mp4',
            size: 1000,
            createdAt: '',
            updatedAt: '',
            ...thumb('v1'),
          },
        ],
        nextCursor: null,
      };
    }
    return { folders: [], media: [], nextCursor: null };
  }

  async listFoldersOnly(): Promise<{ id: string; name: string }[]> {
    return [];
  }

  async getDownloadUrl(fileId: string): Promise<string> {
    return `https://download.test/${fileId}`;
  }

  async getQuota(): Promise<null> {
    return null;
  }
}

function fakeAuth(): AuthManager {
  return {
    getAccountHash: () => 'test-account',
    getStatus: () => ({
      authenticated: true,
      accountMasked: '138****8000',
      expiresAt: null,
      quota: null,
      needsReauth: false,
      demo: false,
    }),
  } as unknown as AuthManager;
}

async function waitForScan(library: LibraryManager): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (library.getSnapshot().scan.status !== 'scanning') return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('scan did not finish');
}

const phoneSource = { id: 'phone', name: '手机相册', path: '我的文件 / 手机相册', recursive: true };

describe('LibraryManager merged folder scan', () => {
  let root: string;
  let gateway: FakeGateway;
  let library: LibraryManager;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'cloudnest-library-'));
    mkdirSync(root, { recursive: true });
    gateway = new FakeGateway();
    library = new LibraryManager({
      auth: fakeAuth(),
      gateway,
      userDataPath: root,
    });
    await library.loadForAccount();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('recursively merges photos and videos, dedupes ids, and ignores non-media files', async () => {
    await library.setSources([phoneSource]);
    await waitForScan(library);
    const snapshot = library.getSnapshot();
    expect(snapshot.scan.status).toBe('done');
    expect(snapshot.sources).toHaveLength(1);
    expect(snapshot.sources[0].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(snapshot.items.map((item) => item.id).sort()).toEqual(['p1', 'p2', 'p3', 'v1']);
    expect(snapshot.items.find((item) => item.id === 'p2')).toMatchObject({
      kind: 'image',
      sourceId: 'phone',
      folderId: 'sub',
      folderName: '2026',
      ext: 'jpg',
    });
    expect(snapshot.items.find((item) => item.id === 'v1')?.kind).toBe('video');
    expect(snapshot.items.find((item) => item.id === 'p3')?.takenAt).toBe('2024-06-15T09:30:00+08:00');
    expect(snapshot.scan.filesFound).toBe(4);
    expect(snapshot.scan.foldersDone).toBe(2);
    expect(snapshot.scan.sourcesDone).toBe(1);
    expect(gateway.listCalls.every((call) => call.withThumbs)).toBe(true);
    expect(gateway.listCalls.filter((call) => call.parentId === 'phone')).toHaveLength(2);
    expect(library.getThumbUrl('p1', 'large')).toBe('https://thumb.test/p1/large.jpg');
    expect(library.getThumbUrl('missing', 'small')).toBeUndefined();
  });

  it('respects the recursive switch and keeps color assignments stable', async () => {
    await library.setSources([phoneSource]);
    await waitForScan(library);
    const firstColor = library.getSnapshot().sources[0].color;
    const subCallsBefore = gateway.listCalls.filter((call) => call.parentId === 'sub').length;
    await library.setSources([{ ...phoneSource, recursive: false }]);
    await waitForScan(library);
    const snapshot = library.getSnapshot();
    expect(snapshot.items.map((item) => item.id).sort()).toEqual(['p1', 'p3']);
    expect(snapshot.sources[0].color).toBe(firstColor);
    expect(snapshot.scan.filesFound).toBe(2);
    expect(gateway.listCalls.filter((call) => call.parentId === 'sub')).toHaveLength(subCallsBefore);
  });

  it('persists sources, items and favorites, and restores them for the next launch', async () => {
    await library.setSources([phoneSource]);
    await waitForScan(library);
    await library.toggleFavorite('v1');
    const reloaded = new LibraryManager({ auth: fakeAuth(), gateway, userDataPath: root });
    await reloaded.loadForAccount();
    const snapshot = reloaded.getSnapshot();
    expect(snapshot.sources).toEqual(library.getSnapshot().sources);
    expect(snapshot.items.map((item) => item.id).sort()).toEqual(['p1', 'p2', 'p3', 'v1']);
    expect(snapshot.favorites).toEqual(['v1']);
    expect(snapshot.lastScanAt).toBeTypeOf('number');
  });

  it('keeps the last good items for a folder that fails during a later refresh', async () => {
    await library.setSources([phoneSource]);
    await waitForScan(library);
    gateway.failSub = true;
    const refreshed = await library.refresh();
    expect(refreshed.started).toBe(true);
    await waitForScan(library);
    const snapshot = library.getSnapshot();
    expect(snapshot.scan.status).toBe('error');
    expect(snapshot.scan.message).toBeTruthy();
    expect(snapshot.items.map((item) => item.id).sort()).toEqual(['p1', 'p2', 'p3', 'v1']);
    expect(snapshot.scan.sourcesDone).toBe(1);
  });

  it('cancels an old selection cleanly when the chosen folders change', async () => {
    await library.setSources([phoneSource]);
    await waitForScan(library);
    const snapshot = await library.setSources([
      { id: 'phone', name: '手机相册', path: '我的文件 / 手机相册', recursive: false },
      { id: 'empty', name: '待整理', path: '我的文件 / 待整理', recursive: true },
    ]);
    expect(snapshot.sources).toHaveLength(2);
    expect(snapshot.sources[1].color).not.toBe(snapshot.sources[0].color);
    await waitForScan(library);
    expect(library.getSnapshot().items.every((item) => item.sourceId === 'phone')).toBe(true);
    await library.clearAccountData();
    expect(library.getSnapshot().items).toEqual([]);
    expect(library.getSnapshot().sources).toEqual([]);
  });
});
