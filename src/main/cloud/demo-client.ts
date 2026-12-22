import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FolderEntry, QuotaInfo } from '../../shared/types';
import { mediaKindFromName } from '../../shared/media';
import type { CloudGateway, CloudListPage, ListedMedia } from './cloud-client';

interface DemoEntry {
  id: string;
  name: string;
  type: 'folder' | 'file';
  parentId: string;
  asset?: string;
  thumbAsset?: string;
  size?: number;
  createdAt?: string;
  updatedAt?: string;
  takenAt?: string;
}

interface DemoManifest {
  entries: DemoEntry[];
}

/**
 * Deterministic local backend used only when CLOUDNEST_DEMO=1. It powers UI tests and design
 * previews without touching a real account, network, or user data directory.
 */
export class DemoCloudClient implements CloudGateway {
  private readonly entries: DemoEntry[];
  private readonly assetsDir: string;
  private readonly assetsById = new Map<string, string>();
  private readonly PAGE_SIZE = 9;

  constructor(manifestPath: string, assetsDir: string) {
    this.assetsDir = path.resolve(assetsDir);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as DemoManifest;
    this.entries = Array.isArray(manifest.entries) ? manifest.entries : [];
    for (const entry of this.entries) {
      if (entry.type === 'file' && entry.asset) this.assetsById.set(entry.id, entry.asset);
    }
  }

  async resolveHost(): Promise<string> {
    return 'demo://local';
  }

  async listFolderPage(parentId: string, cursor: string, _withThumbs: boolean): Promise<CloudListPage> {
    const start = Math.max(0, Number.parseInt(cursor || '0', 10) || 0);
    const children = this.entries
      .filter((entry) => entry.parentId === parentId)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    const slice = children.slice(start, start + this.PAGE_SIZE);
    const folders: FolderEntry[] = [];
    const media: ListedMedia[] = [];
    for (const entry of slice) {
      if (entry.type === 'folder') {
        folders.push({ id: entry.id, name: entry.name });
      } else if (entry.asset && mediaKindFromName(entry.name)) {
        const thumbAsset = entry.thumbAsset ?? entry.asset;
        media.push({
          id: entry.id,
          name: entry.name,
          size: entry.size ?? 0,
          createdAt: entry.createdAt ?? '',
          updatedAt: entry.updatedAt ?? '',
          ...(entry.takenAt ? { takenAt: entry.takenAt } : {}),
          thumbSmall: `demo://${encodeURIComponent(thumbAsset)}`,
          thumbLarge: `demo://${encodeURIComponent(thumbAsset)}`,
        });
      }
    }
    const next = start + this.PAGE_SIZE < children.length ? String(start + this.PAGE_SIZE) : null;
    return { folders, media, nextCursor: next };
  }

  async listFoldersOnly(parentId: string): Promise<FolderEntry[]> {
    return this.entries
      .filter((entry) => entry.parentId === parentId && entry.type === 'folder')
      .map((entry) => ({ id: entry.id, name: entry.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  }

  async getDownloadUrl(fileId: string): Promise<string> {
    const asset = this.assetsById.get(fileId);
    if (!asset) throw new Error('演示文件不存在');
    const target = path.resolve(this.assetsDir, asset);
    if (!target.startsWith(this.assetsDir + path.sep)) throw new Error('演示文件路径无效');
    return pathToFileURL(target).toString();
  }

  async getQuota(): Promise<QuotaInfo | null> {
    const totalBytes = 2.2 * 1024 ** 4;
    const usedBytes = 638 * 1024 ** 3;
    return { totalBytes, usedBytes, freeBytes: totalBytes - usedBytes };
  }

  resolveDemoAsset(url: string): string | null {
    if (!url.startsWith('demo://')) return null;
    const asset = decodeURIComponent(url.slice('demo://'.length));
    const target = path.resolve(this.assetsDir, asset);
    if (!target.startsWith(this.assetsDir + path.sep)) return null;
    return target;
  }
}
