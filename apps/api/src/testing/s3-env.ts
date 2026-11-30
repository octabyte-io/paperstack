import type { S3StorageSettings } from '@paperstack/storage';

/** The api's (or the worker's) settings for keeping files in the given S3 bucket. */
export function s3Env(s3: S3StorageSettings): NodeJS.ProcessEnv {
  return {
    STORAGE_PROVIDER: 's3',
    STORAGE_S3_ENDPOINT: s3.endpoint,
    STORAGE_S3_REGION: s3.region,
    STORAGE_S3_BUCKET: s3.bucket,
    STORAGE_S3_ACCESS_KEY_ID: s3.accessKeyId,
    STORAGE_S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
    STORAGE_S3_FORCE_PATH_STYLE: String(s3.forcePathStyle),
  };
}
