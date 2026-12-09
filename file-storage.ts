import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { FetchHttpHandler } from '@smithy/fetch-http-handler';

export interface StoredFileMetadata {
  contentType: string;
  sha256: string;
}

export interface StoredFile {
  key: string;
  body: Uint8Array;
  contentType: string;
  customMetadata: Record<string, string>;
}

export interface PrintXpressFileStorage {
  put(key: string, body: Uint8Array, metadata: StoredFileMetadata): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export interface B2S3Configuration {
  endpoint: string;
  region: string;
  bucketName: string;
  applicationKeyId: string;
  applicationKey: string;
  requestTimeoutMs?: number;
  forcePathStyle?: boolean;
}

const B2_ENVIRONMENT_VARIABLES = [
  'B2_S3_ENDPOINT',
  'B2_S3_REGION',
  'B2_BUCKET_NAME',
  'B2_APPLICATION_KEY_ID',
  'B2_APPLICATION_KEY',
] as const;

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

export class B2ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'B2ConfigurationError';
  }
}

export function createB2S3FileStorageFromEnvironment(
  environment: Record<string, string | undefined>,
  required = false
): S3CompatiblePrintXpressFileStorage | undefined {
  const configuredValues = B2_ENVIRONMENT_VARIABLES.map((name) => [
    name,
    environment[name]?.trim() || undefined,
  ] as const);
  const configuredCount = configuredValues.filter(([, value]) => value).length;

  if (configuredCount === 0 && !required) return undefined;

  const missing = configuredValues
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new B2ConfigurationError(
      `Backblaze B2 configuration is incomplete. Set required variable(s): ${missing.join(', ')}.`
    );
  }

  const values = Object.fromEntries(configuredValues) as Record<string, string>;
  return new S3CompatiblePrintXpressFileStorage({
    endpoint: values.B2_S3_ENDPOINT,
    region: values.B2_S3_REGION,
    bucketName: values.B2_BUCKET_NAME,
    applicationKeyId: values.B2_APPLICATION_KEY_ID,
    applicationKey: values.B2_APPLICATION_KEY,
  });
}

export class S3CompatiblePrintXpressFileStorage implements PrintXpressFileStorage {
  private readonly client: S3Client;
  private readonly bucketName: string;

  constructor(configuration: B2S3Configuration, client?: S3Client) {
    validateConfiguration(configuration);
    this.bucketName = configuration.bucketName;
    this.client =
      client ||
      new S3Client({
        endpoint: configuration.endpoint,
        region: configuration.region,
        ...(configuration.forcePathStyle === undefined
          ? {}
          : { forcePathStyle: configuration.forcePathStyle }),
        credentials: {
          accessKeyId: configuration.applicationKeyId,
          secretAccessKey: configuration.applicationKey,
        },
        requestHandler: new FetchHttpHandler({
          requestTimeout: configuration.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        }),
        maxAttempts: 2,
      });
  }

  async put(key: string, body: Uint8Array, metadata: StoredFileMetadata): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Body: body,
          ContentLength: body.byteLength,
          ContentType: metadata.contentType,
          Metadata: { sha256: metadata.sha256 },
        })
      );
    } catch (error) {
      throw storageOperationError('upload', error);
    }
  }

  async get(key: string): Promise<StoredFile | null> {
    let response;
    try {
      response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucketName, Key: key })
      );
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw storageOperationError('download', error);
    }

    if (!response.Body) {
      throw new Error('S3-compatible storage download returned an empty response body.');
    }

    try {
      return {
        key,
        body: await response.Body.transformToByteArray(),
        contentType: response.ContentType || 'application/octet-stream',
        customMetadata: response.Metadata || {},
      };
    } catch (error) {
      throw storageOperationError('read download body', error);
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucketName, Key: key })
      );
    } catch (error) {
      throw storageOperationError('delete', error);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      let response;
      try {
        response = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucketName,
            Prefix: prefix,
            ContinuationToken: continuationToken,
            MaxKeys: 1000,
          })
        );
      } catch (error) {
        throw storageOperationError('list', error);
      }

      keys.push(
        ...(response.Contents || [])
          .map((object) => object.Key)
          .filter((key): key is string => typeof key === 'string')
      );
      if (response.IsTruncated && !response.NextContinuationToken) {
        throw new Error(
          'S3-compatible storage listing was truncated without a continuation token.'
        );
      }
      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return keys;
  }
}

function validateConfiguration(configuration: B2S3Configuration): void {
  let endpoint: URL;
  try {
    endpoint = new URL(configuration.endpoint);
  } catch {
    throw new B2ConfigurationError('B2_S3_ENDPOINT must be an absolute HTTP or HTTPS URL.');
  }
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new B2ConfigurationError(
      'B2_S3_ENDPOINT must be an absolute HTTP or HTTPS URL without credentials.'
    );
  }
  if (!configuration.region.trim()) {
    throw new B2ConfigurationError('B2_S3_REGION must not be empty.');
  }
  if (!configuration.bucketName.trim()) {
    throw new B2ConfigurationError('B2_BUCKET_NAME must not be empty.');
  }
  if (!configuration.applicationKeyId.trim()) {
    throw new B2ConfigurationError('B2_APPLICATION_KEY_ID must not be empty.');
  }
  if (!configuration.applicationKey.trim()) {
    throw new B2ConfigurationError('B2_APPLICATION_KEY must not be empty.');
  }
  if (
    configuration.requestTimeoutMs !== undefined &&
    (!Number.isInteger(configuration.requestTimeoutMs) ||
      configuration.requestTimeoutMs < 1)
  ) {
    throw new B2ConfigurationError('The S3 request timeout must be a positive integer.');
  }
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const serviceError = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    serviceError.$metadata?.httpStatusCode === 404 ||
    serviceError.name === 'NoSuchKey' ||
    serviceError.name === 'NotFound'
  );
}

function storageOperationError(operation: string, _error: unknown): Error {
  return new Error(`S3-compatible storage ${operation} operation failed.`);
}
