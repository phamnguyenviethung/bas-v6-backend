import type { ProfilePatch } from './staff.schema';

export class StaffError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
  }
}
export function validateProfile(profile?: ProfilePatch) {
  if (!profile) return;
  if (profile.description != null && profile.description.length > 1000)
    throw new StaffError(422, 'Description must contain at most 1000 characters');
  if (profile.nickname != null && profile.nickname.length > 80)
    throw new StaffError(422, 'Nickname must contain at most 80 characters');
  if (
    profile.generation != null &&
    (!Number.isInteger(profile.generation) || profile.generation < 1 || profile.generation > 2147483647)
  )
    throw new StaffError(422, 'Generation must be a positive integer');
  if (profile.dob != null) {
    const parsed = new Date(`${profile.dob}T00:00:00Z`);
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(profile.dob) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== profile.dob ||
      profile.dob > today
    )
      throw new StaffError(422, 'Date of birth must be a valid date that is not in the future');
  }
}
export function validateRoleIds(ids: string[]) {
  if (ids.length > 100 || new Set(ids).size !== ids.length)
    throw new StaffError(422, 'Role IDs must be unique (maximum 100)');
}

export function normalizeProfile(profile?: ProfilePatch): ProfilePatch | undefined {
  if (!profile) return;
  return {
    ...profile,
    ...(profile.nickname !== undefined ? { nickname: profile.nickname?.trim() || null } : {}),
    ...(profile.description !== undefined ? { description: profile.description?.trim() || null } : {})
  };
}
