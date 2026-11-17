import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'node:stream';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { AppConfig } from '../../config/app-config.service.js';
import type { AccessContext } from '../access-control/access-context.js';

/** Объект хранилища всегда привязан к организации и (при наличии) филиалу. */
export interface StoredObjectRef {
  key: string;
  organizationId: string;
  branchId?: string | null;
}

export interface DownloadLinkRequest extends StoredObjectRef {
  /** Разрешение, которое требуется для доступа к этому типу файлов (например, медицинские документы). */
  permission: PermissionCode;
  /** Имя файла для Content-Disposition (без персональных данных в ключе объекта). */
  fileName?: string;
}

const SAFE_SEGMENT = /^[a-z0-9-]{1,64}$/;

/**
 * Серверная абстракция над S3-совместимым хранилищем (MinIO локально).
 *  - bucket приватный: публичные политики не устанавливаются, доступ только через API;
 *  - временная ссылка выдаётся ТОЛЬКО после проверки разрешения и области ресурса;
 *  - ключи объектов не содержат персональных данных (ФИО, ИИН).
 * Полноценный документооборот (метаданные файлов в БД, загрузка, версии) — в бизнес-модулях.
 */
@Injectable()
export class StorageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  /** Клиент для подписи ссылок с адресом, доступным из браузера. */
  private readonly presignClient: S3Client;
  private readonly bucket: string;

  constructor(private readonly config: AppConfig) {
    const common = {
      region: config.get('S3_REGION'),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE'),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY'),
        secretAccessKey: config.get('S3_SECRET_KEY'),
      },
    };
    this.client = new S3Client({ ...common, endpoint: config.get('S3_ENDPOINT') });
    this.presignClient = new S3Client({ ...common, endpoint: config.get('S3_PUBLIC_ENDPOINT') });
    this.bucket = config.get('S3_BUCKET');
  }

  async onModuleInit(): Promise<void> {
    if (!this.config.get('S3_AUTO_CREATE_BUCKET')) return;
    try {
      await this.ensureBucket();
    } catch (error) {
      // Не блокируем старт API: состояние хранилища видно в /health/ready.
      this.logger.warn({ err: error }, 'Не удалось проверить/создать bucket при старте');
    }
  }

  onModuleDestroy(): void {
    this.client.destroy();
    this.presignClient.destroy();
  }

  /** Создаёт приватный bucket, если его нет. Публичный доступ явно не разрешается. */
  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return;
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode;
      if (status !== 404) throw error;
    }
    await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    try {
      await this.client.send(
        new PutPublicAccessBlockCommand({
          Bucket: this.bucket,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: true,
            RestrictPublicBuckets: true,
          },
        }),
      );
    } catch {
      // MinIO не поддерживает PublicAccessBlock; bucket MinIO приватен по умолчанию.
    }
    this.logger.log(`Создан приватный bucket ${this.bucket}`);
  }

  async checkHealth(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  /** Ключ объекта: org/<orgId>/branch/<branchId|none>/<category>/<uuid>. */
  buildObjectKey(params: {
    organizationId: string;
    branchId?: string | null;
    category: string;
  }): string {
    if (!SAFE_SEGMENT.test(params.category)) {
      throw new Error('Категория файла должна состоять из [a-z0-9-]');
    }
    const branch = params.branchId ?? 'none';
    return `org/${params.organizationId}/branch/${branch}/${params.category}/${randomUUID()}`;
  }

  /** Загрузка объекта (вызывается сервисами модулей после собственной проверки прав). */
  async putObject(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  /**
   * Временная ссылка на скачивание. Проверяет, что у пользователя есть `permission`
   * в области организации/филиала, которой принадлежит объект, и что ключ соответствует области.
   */
  async createDownloadLink(
    context: AccessContext,
    request: DownloadLinkRequest,
  ): Promise<{ url: string; expiresIn: number }> {
    if (!context.canAccess(request.permission, request)) {
      throw AppException.forbidden();
    }
    const expectedPrefix = `org/${request.organizationId}/branch/${request.branchId ?? 'none'}/`;
    if (!request.key.startsWith(expectedPrefix) || request.key.includes('..')) {
      throw AppException.forbidden();
    }
    const expiresIn = this.config.get('S3_PRESIGN_TTL_SECONDS');
    const url = await getSignedUrl(
      this.presignClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: request.key,
        ...(request.fileName
          ? {
              ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(request.fileName)}`,
            }
          : {}),
      }),
      { expiresIn },
    );
    return { url, expiresIn };
  }

  /**
   * Потоковое чтение объекта для отдачи через API (same-origin). Вызывающий сервис ОБЯЗАН
   * предварительно проверить права на сущность-владельца файла.
   */
  async getObjectStream(key: string): Promise<{ stream: Readable; contentLength?: number }> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    const body = response.Body;
    if (!body) throw new Error('Пустой ответ хранилища');
    const stream =
      body instanceof Readable ? body : Readable.fromWeb(body.transformToWebStream() as never);
    return {
      stream,
      ...(response.ContentLength !== undefined ? { contentLength: response.ContentLength } : {}),
    };
  }

  /** Удаление объекта (компенсация при ошибке записи метаданных в БД). */
  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
