import { avatarStyleIds } from './avatar-styles';
import { t } from 'elysia';
import { permissionsSchema } from '../permissions/permissions.schema';

export const profilePatchSchema = t.Object(
  {
    nickname: t.Optional(t.Nullable(t.String({ maxLength: 80 }))),
    description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
    generation: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 2147483647 }))),
    dob: t.Optional(t.Nullable(t.String({ format: 'date' }))),
    sex: t.Optional(t.Nullable(t.Union([t.Literal('male'), t.Literal('female'), t.Literal('other')]))),
    isActive: t.Optional(t.Boolean()),
    workingStatus: t.Optional(t.Union([t.Literal('active'), t.Literal('inactive')]))
  },
  { additionalProperties: false }
);
export type ProfilePatch = typeof profilePatchSchema.static;
export const roleSchema = t.Object({
  permissions: permissionsSchema,
  id: t.String(),
  code: t.String(),
  name: t.String(),
  description: t.Nullable(t.String()),
  createdAt: t.Date(),
  updatedAt: t.Date()
});
export const staffProfileSchema = t.Object({
  userId: t.String(),
  nickname: t.Nullable(t.String()),
  description: t.Nullable(t.String()),
  onboardingCompleted: t.Boolean(),
  onboardingCompletedAt: t.Nullable(t.Date()),
  dobUndisclosed: t.Boolean(),
  sexUndisclosed: t.Boolean(),
  generation: t.Nullable(t.Integer()),
  dob: t.Nullable(t.String({ format: 'date' })),
  sex: t.Nullable(t.Union([t.Literal('male'), t.Literal('female'), t.Literal('other')])),
  isActive: t.Boolean(),
  workingStatus: t.Union([t.Literal('active'), t.Literal('inactive')]),
  mcpApiKey: t.Optional(t.Nullable(t.String())),
  createdAt: t.Date(),
  updatedAt: t.Date()
});
export const staffUserSchema = t.Object({
  isSuperAdmin: t.Boolean(),
  permissions: permissionsSchema,
  id: t.String(),
  name: t.String(),
  email: t.String(),
  emailVerified: t.Boolean(),
  image: t.Nullable(t.String()),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  profile: staffProfileSchema,
  roles: t.Array(roleSchema)
});
export const wrappedStaffSchema = t.Object({ user: staffUserSchema });
export const roleIdsSchema = t.Array(t.String({ minLength: 1 }), { maxItems: 100, uniqueItems: true });
export const createStaffSchema = t.Object(
  {
    name: t.String({ minLength: 1, maxLength: 200 }),
    email: t.String({ format: 'email', maxLength: 320 }),
    password: t.Optional(t.String({ minLength: 8, maxLength: 128 })),
    isSuperAdmin: t.Optional(t.Boolean()),
    profile: t.Optional(profilePatchSchema),
    roleIds: t.Optional(roleIdsSchema)
  },
  { additionalProperties: false }
);
export type CreateStaffInput = typeof createStaffSchema.static;
export const updateStaffSchema = t.Object(
  {
    name: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
    email: t.Optional(t.String({ format: 'email', maxLength: 320 })),
    isSuperAdmin: t.Optional(t.Boolean()),
    profile: t.Optional(profilePatchSchema)
  },
  { additionalProperties: false, minProperties: 1 }
);
export type UpdateStaffInput = typeof updateStaffSchema.static;
export const listStaffQuerySchema = t.Object(
  {
    searchValue: t.Optional(t.String({ maxLength: 300 })),
    searchField: t.Optional(t.Union([t.Literal('email'), t.Literal('name')])),
    limit: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
    offset: t.Optional(t.Integer({ minimum: 0 })),
    sortBy: t.Optional(
      t.Union([t.Literal('createdAt'), t.Literal('name'), t.Literal('email'), t.Literal('generation')])
    ),
    sortDirection: t.Optional(t.Union([t.Literal('asc'), t.Literal('desc')])),
    roleId: t.Optional(t.String()),
    generation: t.Optional(t.Integer({ minimum: 1 })),
    isActive: t.Optional(t.Boolean()),
    workingStatus: t.Optional(t.Union([t.Literal('active'), t.Literal('inactive')]))
  },
  { additionalProperties: false }
);
export type ListStaffQuery = typeof listStaffQuerySchema.static;

export const importStaffSchema = t.Object(
  { emails: t.Array(t.String({ format: 'email', maxLength: 320 }), { minItems: 1, maxItems: 100 }) },
  { additionalProperties: false }
);
export const importStaffResultSchema = t.Object({ imported: t.Array(t.String()), skipped: t.Array(t.String()) });
export const onboardingSchema = t.Object(
  {
    name: t.String({ minLength: 1, maxLength: 200 }),
    nickname: t.String({ minLength: 1, maxLength: 80 }),
    description: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
    dob: t.Nullable(t.String({ format: 'date' })),
    sex: t.Nullable(t.Union([t.Literal('male'), t.Literal('female'), t.Literal('other')])),
    dobUndisclosed: t.Boolean(),
    sexUndisclosed: t.Boolean(),
    avatar: t.Union([
      t.Object(
        {
          kind: t.Literal('dicebear'),
          style: t.Union(avatarStyleIds.map((style) => t.Literal(style))),
          seed: t.String({ minLength: 1, maxLength: 100, pattern: '^[a-zA-Z0-9_-]+$' })
        },
        { additionalProperties: false }
      ),
      t.Object(
        { kind: t.Literal('upload'), publicId: t.String({ minLength: 1, maxLength: 500 }) },
        { additionalProperties: false }
      ),
      t.Object({ kind: t.Literal('existing') }, { additionalProperties: false })
    ])
  },
  { additionalProperties: false }
);
export type OnboardingInput = typeof onboardingSchema.static;
