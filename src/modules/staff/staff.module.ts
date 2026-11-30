import { Elysia, status, t } from 'elysia';
import { authenticated, superAdmin } from '@/lib/auth-guard';
import {
  createStaff,
  importStaff,
  deleteStaff,
  getStaff,
  listStaff,
  regenerateMcpApiKey,
  setStaffRoles,
  StaffError,
  updateStaff
} from './staff.service';
import { completeOnboarding } from './onboarding.service';
import { updateOwnAccount } from './account.service';
import { uploadStaffAvatar, AVATAR_MAX_BYTES } from './staff-avatar.service';
import {
  importStaffSchema,
  importStaffResultSchema,
  onboardingSchema,
  createStaffSchema,
  listStaffQuerySchema,
  roleIdsSchema,
  roleSchema,
  staffProfileSchema,
  staffUserSchema,
  updateStaffSchema,
  wrappedStaffSchema
} from './staff.schema';

const id = t.Object({ id: t.String({ minLength: 1 }) });
const adminRoutes = new Elysia({ name: 'modules.staff.admin' })
  .use(superAdmin())
  .get('/', ({ query }) => listStaff(query), {
    query: listStaffQuerySchema,
    response: t.Object({ users: t.Array(staffUserSchema), total: t.Number(), limit: t.Number(), offset: t.Number() }),
    detail: { summary: 'List staff profiles and roles', tags: ['Staff'] }
  })
  .get('/:id', ({ params }) => getStaff(params.id), {
    params: id,
    response: wrappedStaffSchema,
    detail: { summary: 'Get staff', tags: ['Staff'] }
  })
  .post('/import', ({ body, session }) => importStaff(body.emails, session.sub), {
    body: importStaffSchema,
    response: importStaffResultSchema,
    detail: { summary: 'Import staff from email addresses for Google login', tags: ['Staff'] }
  })
  .post('/', ({ body, session }) => createStaff(body, session.sub), {
    body: createStaffSchema,
    response: wrappedStaffSchema,
    detail: { summary: 'Create staff', tags: ['Staff'] }
  })
  .patch('/:id', ({ params, body, session }) => updateStaff(params.id, body, session.sub), {
    params: id,
    body: updateStaffSchema,
    response: wrappedStaffSchema,
    detail: { summary: 'Update staff account and profile', tags: ['Staff'] }
  })
  .put('/:id/roles', ({ params, body, session }) => setStaffRoles(params.id, body.roleIds, session.sub), {
    params: id,
    body: t.Object({ roleIds: roleIdsSchema }, { additionalProperties: false }),
    response: wrappedStaffSchema,
    detail: { summary: 'Replace staff role assignments', tags: ['Staff'] }
  })
  .delete('/:id', ({ params, session }) => deleteStaff(params.id, session.sub), {
    params: id,
    response: t.Object({ success: t.Boolean() }),
    detail: { summary: 'Delete staff', tags: ['Staff'] }
  });

export const staffModule = new Elysia({ name: 'modules.staff', prefix: '/staff' })
  .onError(({ error, code }) => {
    if (error instanceof StaffError) return status(error.status, { message: error.message });
    if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
    return status(500, { message: 'Internal server error' });
  })
  .model({ StaffUser: staffUserSchema, StaffProfile: staffProfileSchema, StaffRole: roleSchema })
  .use(
    new Elysia({ name: 'modules.staff.current' })
      .use(authenticated({ allowIncompleteOnboarding: true }))
      .post('/me/onboarding', ({ body, session }) => completeOnboarding(session.sub, body), {
        body: onboardingSchema,
        response: wrappedStaffSchema,
        detail: { summary: 'Complete staff onboarding once', tags: ['Staff'] }
      })
      .post('/me/avatar', ({ body, session }) => uploadStaffAvatar(session.sub, body.file), {
        type: 'multipart/form-data',
        body: t.Object({
          file: t.File({ type: ['image/jpeg', 'image/png', 'image/webp'], maxSize: AVATAR_MAX_BYTES })
        }),
        response: t.Object({ publicId: t.String(), url: t.String() }),
        detail: { summary: 'Upload your account avatar', tags: ['Staff'] }
      })
      .get('/me', ({ session }) => getStaff(session.sub), {
        response: wrappedStaffSchema,
        detail: { summary: 'Get current active staff profile and live roles', tags: ['Staff'] }
      })
      .post('/me/mcp-key/regenerate', ({ session }) => regenerateMcpApiKey(session.sub), {
        response: wrappedStaffSchema,
        detail: { summary: 'Regenerate personal MCP API key', tags: ['Staff'] }
      })
  )
  .use(
    new Elysia({ name: 'modules.staff.account' })
      .use(authenticated())
      .patch('/me', ({ body, session }) => updateOwnAccount(session.sub, body), {
        body: onboardingSchema,
        response: wrappedStaffSchema,
        detail: { summary: 'Update your own identity and avatar', tags: ['Staff'] }
      })
  )
  .use(adminRoutes);
