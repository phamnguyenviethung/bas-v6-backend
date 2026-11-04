import { expect, test } from 'bun:test';
import { validateProfile, validateRoleIds, StaffError } from '@/modules/staff/staff.rules';
test('optional profile fields support clearing and valid leap days', () => {
  expect(() => validateProfile()).not.toThrow();
  expect(() => validateProfile({ generation: null, dob: null, sex: null })).not.toThrow();
  expect(() => validateProfile({ generation: 6, dob: '2000-02-29' })).not.toThrow();
});
test('invalid generations and invalid or future calendar dates are rejected', () => {
  for (const generation of [0, -1, 1.5, 2147483648]) expect(() => validateProfile({ generation })).toThrow(StaffError);
  for (const dob of ['2025-02-30', 'invalid', '2099-01-01']) expect(() => validateProfile({ dob })).toThrow(StaffError);
});
test('role replacement accepts empty lists but rejects duplicates and excessive assignments', () => {
  expect(() => validateRoleIds([])).not.toThrow();
  expect(() => validateRoleIds(['one', 'two'])).not.toThrow();
  expect(() => validateRoleIds(['one', 'one'])).toThrow(StaffError);
  expect(() => validateRoleIds(Array.from({ length: 101 }, (_, i) => String(i)))).toThrow(StaffError);
});

test('nicknames are optional, normalized and limited to 80 characters', async () => {
  const { normalizeProfile } = await import('@/modules/staff/staff.rules');
  expect(normalizeProfile()).toBeUndefined();
  expect(normalizeProfile({})).toEqual({});
  expect(normalizeProfile({ nickname: ' Mây ' })).toEqual({ nickname: 'Mây' });
  expect(normalizeProfile({ nickname: '   ' })).toEqual({ nickname: null });
  expect(normalizeProfile({ nickname: null })).toEqual({ nickname: null });
  expect(() => validateProfile({ nickname: 'x'.repeat(81) })).toThrow(StaffError);
});
