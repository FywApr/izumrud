import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../config/app-config.service.js';
import { AppException } from '../../common/errors/app.exception.js';
import { AccessContext } from '../access-control/access-context.js';
import { StorageService } from './storage.service.js';

const values: Record<string, unknown> = {
  S3_REGION: 'us-east-1',
  S3_FORCE_PATH_STYLE: true,
  S3_ACCESS_KEY: 'test-access',
  S3_SECRET_KEY: 'test-secret-key',
  S3_ENDPOINT: 'http://minio:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'izumrud-private',
  S3_AUTO_CREATE_BUCKET: false,
  S3_PRESIGN_TTL_SECONDS: 120,
};
const config = { get: (key: string) => values[key] } as unknown as AppConfig;

const ORG = '00000000-0000-4000-8000-000000000001';
const BRANCH = '00000000-0000-4000-8000-000000000002';
const OTHER_BRANCH = '00000000-0000-4000-8000-000000000003';

describe('StorageService.createDownloadLink', () => {
  const storage = new StorageService(config);
  const key = storage.buildObjectKey({
    organizationId: ORG,
    branchId: BRANCH,
    category: 'documents',
  });

  it('строит ключ без персональных данных с привязкой к области', () => {
    expect(key).toMatch(new RegExp(`^org/${ORG}/branch/${BRANCH}/documents/[0-9a-f-]{36}$`));
    expect(() => storage.buildObjectKey({ organizationId: ORG, category: 'Иванов' })).toThrow();
  });

  it('выдаёт временную ссылку на публичный endpoint при наличии права в области филиала', async () => {
    const ctx = new AccessContext('u', [
      {
        permission: 'files.read',
        scope: { type: 'BRANCH', organizationId: ORG, branchId: BRANCH },
      },
    ]);
    const link = await storage.createDownloadLink(ctx, {
      key,
      organizationId: ORG,
      branchId: BRANCH,
      permission: 'files.read',
    });
    expect(link.expiresIn).toBe(120);
    expect(link.url.startsWith('http://localhost:9000/izumrud-private/org/')).toBe(true);
    expect(link.url).toContain('X-Amz-Expires=120');
  });

  it('отказывает без права или вне области', async () => {
    const otherBranch = new AccessContext('u', [
      {
        permission: 'files.read',
        scope: { type: 'BRANCH', organizationId: ORG, branchId: OTHER_BRANCH },
      },
    ]);
    await expect(
      storage.createDownloadLink(otherBranch, {
        key,
        organizationId: ORG,
        branchId: BRANCH,
        permission: 'files.read',
      }),
    ).rejects.toBeInstanceOf(AppException);

    const noPermission = new AccessContext('u', [
      { permission: 'audit.read', scope: { type: 'NETWORK' } },
    ]);
    await expect(
      storage.createDownloadLink(noPermission, {
        key,
        organizationId: ORG,
        branchId: BRANCH,
        permission: 'files.read',
      }),
    ).rejects.toBeInstanceOf(AppException);
  });

  it('отказывает, если ключ не принадлежит заявленной области', async () => {
    const network = new AccessContext('u', [
      { permission: 'files.read', scope: { type: 'NETWORK' } },
    ]);
    await expect(
      storage.createDownloadLink(network, {
        key,
        organizationId: ORG,
        branchId: OTHER_BRANCH,
        permission: 'files.read',
      }),
    ).rejects.toBeInstanceOf(AppException);
  });
});
