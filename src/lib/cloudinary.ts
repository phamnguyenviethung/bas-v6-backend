import { Buffer } from 'node:buffer';
import { v2 as cloudinary } from 'cloudinary';
import type { ConfessionMediaType } from '@/lib/db/schema/main-schema';
import logger from '@/configs/logger.config';

const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME as string;
const API_KEY = process.env.CLOUDINARY_API_KEY as string;
const API_SECRET = process.env.CLOUDINARY_API_SECRET as string;

/** Folder all confession assets land in. */
export const UPLOAD_FOLDER = process.env.CLOUDINARY_UPLOAD_FOLDER || 'confessions';

cloudinary.config({
  cloud_name: CLOUD_NAME,
  api_key: API_KEY,
  api_secret: API_SECRET,
  secure: true
});

export { cloudinary };

/** Cloudinary resource_type for a given media kind. */
const resourceTypeOf = (type: ConfessionMediaType) => (type === 'video' ? 'video' : 'image');

const mediaTypeFromMime = (mime: string): ConfessionMediaType | null => {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return null;
};

export interface UploadSignature {
  signature: string;
  timestamp: number;
  apiKey: string;
  cloudName: string;
  folder: string;
}

/**
 * Produce signed params for a direct client upload. The client posts the file
 * straight to Cloudinary with these fields, so BE never streams the bytes.
 * Only the params included here are signed — the client must send the same ones.
 */
export const signUpload = (): UploadSignature => {
  const timestamp = Math.round(Date.now() / 1000);
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder: UPLOAD_FOLDER }, API_SECRET);

  return {
    signature,
    timestamp,
    apiKey: API_KEY,
    cloudName: CLOUD_NAME,
    folder: UPLOAD_FOLDER
  };
};

export interface VerifiedAsset {
  publicId: string;
  type: ConfessionMediaType;
  url: string;
  format: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  duration: number | null;
}

const mapAsset = (
  asset: {
    public_id: string;
    secure_url: string;
    format?: string | null;
    width?: number | null;
    height?: number | null;
    bytes?: number | null;
    duration?: number | null;
  },
  type: ConfessionMediaType
): VerifiedAsset => ({
  publicId: asset.public_id,
  type,
  url: asset.secure_url,
  format: asset.format ?? null,
  width: asset.width ?? null,
  height: asset.height ?? null,
  bytes: asset.bytes ?? null,
  // Cloudinary returns duration as a float (seconds) for video.
  duration: asset.duration != null ? Math.round(asset.duration) : null
});

/** Upload a dev-provided File through the backend, mirroring the FE Cloudinary step. */
export const uploadAsset = async (file: File): Promise<VerifiedAsset> => {
  const type = mediaTypeFromMime(file.type);
  if (!type) {
    throw new Error(`Unsupported media type: ${file.type || 'unknown'}`);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await new Promise<any>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: UPLOAD_FOLDER, resource_type: resourceTypeOf(type) },
      (err, res) => {
        if (err || !res) {
          reject(err ?? new Error('Cloudinary upload failed'));
          return;
        }
        resolve(res);
      }
    );

    stream.end(buffer);
  });

  return mapAsset(result, type);
};

/**
 * Confirm an asset exists and read its *real* metadata from Cloudinary. Never
 * trust client-sent size/dimensions — these server-fetched values drive the
 * limit checks. Returns null if the asset can't be found.
 */
export const verifyAndFetchAsset = async (
  publicId: string,
  type: ConfessionMediaType
): Promise<VerifiedAsset | null> => {
  try {
    const res = await cloudinary.api.resource(publicId, {
      resource_type: resourceTypeOf(type)
    });

    return mapAsset(res, type);
  } catch (err) {
    logger.warn('cloudinary.verifyAndFetchAsset failed for %s: %s', publicId, String(err));
    return null;
  }
};

/**
 * Best-effort cleanup of orphaned uploads when a confession fails to persist.
 * Groups by resource_type because Cloudinary deletes per type. Never throws.
 */
export const deleteAssets = async (assets: { publicId: string; type: ConfessionMediaType }[]): Promise<void> => {
  if (assets.length === 0) return;

  const byType = new Map<'image' | 'video', string[]>();
  for (const a of assets) {
    const rt = resourceTypeOf(a.type);
    const list = byType.get(rt) ?? [];
    list.push(a.publicId);
    byType.set(rt, list);
  }

  await Promise.all(
    [...byType.entries()].map(([resource_type, publicIds]) =>
      cloudinary.api.delete_resources(publicIds, { resource_type }).catch((err) => {
        logger.warn('cloudinary.deleteAssets failed: %s', String(err));
      })
    )
  );
};
