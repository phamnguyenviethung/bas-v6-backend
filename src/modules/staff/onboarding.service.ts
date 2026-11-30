import { avatarStyleIds, type AvatarStyleId } from './avatar-styles';
import { eq } from 'drizzle-orm';
import { users } from '@/lib/db/schema/auth-schema';
import { staffProfiles } from '@/lib/db/schema/staff-schema';
import { getStaff, staffTransaction } from './staff.service';
import { StaffError, validateProfile } from './staff.rules';
import { verifiedStaffAvatar } from './staff-avatar.service';
import type { OnboardingInput } from './staff.schema';

export function validateOnboarding(input: OnboardingInput) {
  if (
    !input.name.trim() ||
    input.name.trim().length > 200 ||
    !input.nickname.trim() ||
    input.nickname.trim().length > 80
  )
    throw new StaffError(422, 'Full name and nickname are required');
  if (input.description != null && input.description.length > 1000)
    throw new StaffError(422, 'Description must contain at most 1000 characters');
  if ((!input.dobUndisclosed && !input.dob) || (!input.sexUndisclosed && !input.sex))
    throw new StaffError(422, 'Provide the information or select prefer not to disclose');
  validateProfile({ dob: input.dobUndisclosed ? null : input.dob, sex: input.sexUndisclosed ? null : input.sex });
}
export function dicebearAvatar(style: string, seed: string) {
  if (!avatarStyleIds.includes(style as AvatarStyleId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(seed))
    throw new StaffError(422, 'Choose an avatar from the library');
  return `https://api.dicebear.com/10.x/${style}/svg?seed=${encodeURIComponent(seed)}`;
}
/** Atomic and idempotent: retries never overwrite a profile that has already completed onboarding. */
export async function completeOnboarding(userId: string, input: OnboardingInput) {
  validateOnboarding(input);
  const current = await getStaff(userId);
  if (!current.user.profile.isActive) throw new StaffError(403, 'Staff account is inactive');
  if (current.user.profile.onboardingCompleted) return current;
  const image =
    input.avatar.kind === 'dicebear'
      ? dicebearAvatar(input.avatar.style, input.avatar.seed)
      : input.avatar.kind === 'upload'
        ? await verifiedStaffAvatar(userId, input.avatar.publicId)
        : current.user.image;
  return staffTransaction(async (tx) => {
    const { user } = await getStaff(userId, tx);
    if (!user.profile.isActive) throw new StaffError(403, 'Staff account is inactive');
    if (user.profile.onboardingCompleted) return { user };
    await tx.update(users).set({ name: input.name.trim(), image }).where(eq(users.id, userId));
    await tx
      .update(staffProfiles)
      .set({
        nickname: input.nickname.trim(),
        description: input.description?.trim() || null,
        dob: input.dobUndisclosed ? null : input.dob,
        sex: input.sexUndisclosed ? null : input.sex,
        dobUndisclosed: input.dobUndisclosed,
        sexUndisclosed: input.sexUndisclosed,
        onboardingCompleted: true,
        onboardingCompletedAt: new Date()
      })
      .where(eq(staffProfiles.userId, userId));
    return getStaff(userId, tx);
  });
}
