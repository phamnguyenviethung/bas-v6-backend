import { cloudinary } from '@/lib/cloudinary';
import { StaffError } from './staff.rules';

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export function avatarFolder(userId: string) {
  const folder = (process.env.CLOUDINARY_AVATAR_UPLOAD_FOLDER || 'bas/staff-avatars').replace(/^\/+|\/+$/g, '');
  if (!folder || folder.split('/').some((part) => !part || part === '.' || part === '..'))
    throw new StaffError(422, 'Invalid avatar folder configuration');
  return `${folder}/${userId}`;
}
export function assertAvatarFile(bytes: Uint8Array, mime: string) {
  const png =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 13 &&
    bytes[5] === 10 &&
    bytes[6] === 26 &&
    bytes[7] === 10;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp =
    Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP';
  if (
    !bytes.length ||
    bytes.length > AVATAR_MAX_BYTES ||
    !((mime === 'image/png' && png) || (mime === 'image/jpeg' && jpeg) || (mime === 'image/webp' && webp))
  )
    throw new StaffError(422, 'Choose a JPG, PNG or WebP image up to 5 MB');
}
export async function uploadStaffAvatar(userId: string, file: File) {
  if (file.size > AVATAR_MAX_BYTES) throw new StaffError(422, 'Avatar exceeds the 5 MB limit');
  const bytes = Buffer.from(await file.arrayBuffer());
  assertAvatarFile(bytes, file.type);
  try {
    const result = await new Promise<{ public_id: string; secure_url: string }>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: avatarFolder(userId),
          public_id: crypto.randomUUID(),
          resource_type: 'image',
          overwrite: false,
          format: 'webp',
          transformation: [{ width: 512, height: 512, crop: 'fill', gravity: 'auto', quality: 'auto' }]
        },
        (error, result) => (error || !result ? reject(error ?? new Error('Upload failed')) : resolve(result))
      );
      stream.end(bytes);
    });
    return { publicId: result.public_id, url: result.secure_url };
  } catch {
    throw new StaffError(422, 'Could not upload avatar; choose a valid image or try again');
  }
}
export async function verifiedStaffAvatar(userId: string, publicId: string) {
  const prefix = `${avatarFolder(userId)}/`;
  if (!publicId.startsWith(prefix) || !/^[a-zA-Z0-9_-]+$/.test(publicId.slice(prefix.length)))
    throw new StaffError(422, 'Avatar does not belong to this staff member');
  try {
    const asset = await cloudinary.api.resource(publicId, { resource_type: 'image' });
    if (
      !['jpg', 'jpeg', 'png', 'webp'].includes(asset.format) ||
      !Number.isFinite(asset.bytes) ||
      asset.bytes <= 0 ||
      asset.bytes > AVATAR_MAX_BYTES ||
      !asset.width ||
      !asset.height ||
      !asset.secure_url?.startsWith('https://')
    )
      throw new Error('Invalid avatar metadata');
    return asset.secure_url as string;
  } catch {
    throw new StaffError(422, 'Avatar could not be verified; upload the image again');
  }
}
