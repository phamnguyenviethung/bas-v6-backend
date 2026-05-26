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

    return {
      publicId: res.public_id,
      type,
      url: res.secure_url,
      format: res.format ?? null,
      width: res.width ?? null,
      height: res.height ?? null,
      bytes: res.bytes ?? null,
      // Cloudinary returns duration as a float (seconds) for video.
      duration: res.duration != null ? Math.round(res.duration) : null
    };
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
