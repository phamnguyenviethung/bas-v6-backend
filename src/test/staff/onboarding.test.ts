import { avatarStyleIds } from '@/modules/staff/avatar-styles';
import { expect, test } from 'bun:test';
import { dicebearAvatar, validateOnboarding } from '@/modules/staff/onboarding.service';
import {
  assertAvatarFile,
  avatarFolder,
  uploadStaffAvatar,
  verifiedStaffAvatar,
  AVATAR_MAX_BYTES
} from '@/modules/staff/staff-avatar.service';
import type { OnboardingInput } from '@/modules/staff/staff.schema';
import { cloudinaryState, resetCloudinaryState } from '../setup';
const input: OnboardingInput = {
  name: 'Họ tên',
  nickname: 'Nickname',
  description: null,
  dob: null,
  sex: null,
  dobUndisclosed: true,
  sexUndisclosed: true,
  avatar: { kind: 'dicebear', style: 'notionists', seed: 'seed-1' }
};
test('onboarding requires real names and validates only disclosed demographics', () => {
  expect(() => validateOnboarding(input)).not.toThrow();
  for (const patch of [
    { name: '  ' },
    { nickname: '' },
    { name: 'x'.repeat(201) },
    { nickname: 'x'.repeat(81) },
    { description: 'x'.repeat(1001) },
    { dobUndisclosed: false },
    { sexUndisclosed: false },
    { dobUndisclosed: false, dob: '2025-02-30' },
    { dobUndisclosed: false, dob: '2099-01-01' }
  ])
    expect(() => validateOnboarding({ ...input, ...patch })).toThrow();
  expect(() =>
    validateOnboarding({ ...input, dobUndisclosed: false, dob: '2000-02-29', sexUndisclosed: false, sex: 'other' })
  ).not.toThrow();
  expect(() => validateOnboarding({ ...input, dob: '2099-01-01' })).not.toThrow();
});
test('DiceBear accepts only known styles and opaque seeds', () => {
  expect(dicebearAvatar('notionists', 'seed-1')).toBe('https://api.dicebear.com/10.x/notionists/svg?seed=seed-1');
  for (const [style, seed] of [
    ['unknown', 'seed'],
    ['lorelei', 'email@example.test'],
    ['shapes', '../bad'],
    ['shapes', '']
  ])
    expect(() => dicebearAvatar(style!, seed!)).toThrow();
});
test('avatar uploads reject oversized files, incorrect MIME and non-image signatures', () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  expect(() => assertAvatarFile(png, 'image/png')).not.toThrow();
  expect(() => assertAvatarFile(new Uint8Array([255, 216, 255, 1]), 'image/jpeg')).not.toThrow();
  expect(() => assertAvatarFile(new TextEncoder().encode('RIFF1234WEBP'), 'image/webp')).not.toThrow();
  expect(() => assertAvatarFile(png, 'image/jpeg')).toThrow();
  expect(() => assertAvatarFile(new TextEncoder().encode('<svg></svg>'), 'image/png')).toThrow();
  expect(() => assertAvatarFile(new Uint8Array(AVATAR_MAX_BYTES + 1), 'image/png')).toThrow();
});
test('avatar uploads use the configured user folder and verify ownership plus Cloudinary metadata', async () => {
  resetCloudinaryState();
  const original = process.env.CLOUDINARY_AVATAR_UPLOAD_FOLDER;
  process.env.CLOUDINARY_AVATAR_UPLOAD_FOLDER = 'custom-avatars';
  try {
    const publicId = `${avatarFolder('user-1')}/avatar-1`;
    cloudinaryState.uploadResponses.push({
      public_id: publicId,
      secure_url: 'https://cdn.test/avatar.webp',
      format: 'webp',
      width: 512,
      height: 512,
      bytes: 128
    });
    const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'avatar.png', { type: 'image/png' });
    expect((await uploadStaffAvatar('user-1', file)).publicId).toBe(publicId);
    cloudinaryState.resources[publicId] = {
      public_id: publicId,
      secure_url: 'https://cdn.test/avatar.webp',
      format: 'webp',
      width: 512,
      height: 512,
      bytes: 128
    };
    expect(await verifiedStaffAvatar('user-1', publicId)).toBe('https://cdn.test/avatar.webp');
    await expect(verifiedStaffAvatar('user-2', publicId)).rejects.toThrow();
    await expect(verifiedStaffAvatar('user-1', 'custom-avatars/user-1/../elsewhere')).rejects.toThrow();
    cloudinaryState.resources[publicId].bytes = AVATAR_MAX_BYTES + 1;
    await expect(verifiedStaffAvatar('user-1', publicId)).rejects.toThrow();
    cloudinaryState.uploadError = new Error('Upload failed');
    await expect(uploadStaffAvatar('user-1', file)).rejects.toThrow();
  } finally {
    if (original === undefined) delete process.env.CLOUDINARY_AVATAR_UPLOAD_FOLDER;
    else process.env.CLOUDINARY_AVATAR_UPLOAD_FOLDER = original;
    resetCloudinaryState();
  }
});

test('onboarding supports the complete avatar catalogue', () => {
  expect(avatarStyleIds).toHaveLength(61);
  for (const style of avatarStyleIds) expect(dicebearAvatar(style, 'opaque-seed')).toContain(`/10.x/${style}/svg`);
});
