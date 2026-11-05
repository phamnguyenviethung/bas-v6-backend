import { eq } from 'drizzle-orm';
import { users } from '@/lib/db/schema/auth-schema';
import { staffProfiles } from '@/lib/db/schema/staff-schema';
import { getStaff, staffTransaction } from './staff.service';
import { StaffError } from './staff.rules';
import { dicebearAvatar, validateOnboarding } from './onboarding.service';
import { verifiedStaffAvatar } from './staff-avatar.service';
import type { OnboardingInput } from './staff.schema';

/** Self-service only: identity comes from the session, never from the request body. */
export async function updateOwnAccount(userId: string, input: OnboardingInput) {
  validateOnboarding(input);
  const image =
    input.avatar.kind === 'dicebear'
      ? dicebearAvatar(input.avatar.style, input.avatar.seed)
      : input.avatar.kind === 'upload'
        ? await verifiedStaffAvatar(userId, input.avatar.publicId)
        : undefined;
  return staffTransaction(async (tx) => {
    const { user } = await getStaff(userId, tx);
    if (!user.profile.isActive || !user.profile.onboardingCompleted)
      throw new StaffError(403, 'Complete onboarding before editing your account');
    await tx
      .update(users)
      .set({ name: input.name.trim(), ...(image !== undefined ? { image } : {}) })
      .where(eq(users.id, userId));
    await tx
      .update(staffProfiles)
      .set({
        nickname: input.nickname.trim(),
        description: input.description?.trim() || null,
        dob: input.dobUndisclosed ? null : input.dob,
        sex: input.sexUndisclosed ? null : input.sex,
        dobUndisclosed: input.dobUndisclosed,
        sexUndisclosed: input.sexUndisclosed
      })
      .where(eq(staffProfiles.userId, userId));
    return getStaff(userId, tx);
  });
}
