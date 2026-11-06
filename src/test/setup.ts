/**
 * Test preload. Runs before any test imports the modules under test, so the
 * real Postgres connection (@/lib/db/orm), Cloudinary SDK config, logger
 * transports, and remote JWKS (auth-guard) never initialise.
 *
 * Mocks are intentionally simple and driven by mutable `state` that individual
 * tests script via the helpers re-exported from src/test/confession/_mocks.ts.
 */
import { mock } from 'bun:test';
import { Elysia, status } from 'elysia';
import { Writable } from 'node:stream';

// --- Env the in-scope modules read at import time -------------------------
process.env.NODE_ENV = 'test';
process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';
process.env.CLOUDINARY_UPLOAD_FOLDER = 'confessions';
process.env.IP_HASH_SALT = 'test-salt';

// =========================================================================
// Mock state — mutated by tests, read by the fake db.
// =========================================================================
export interface DbState {
  /** Rows returned by db.query.confessions.findMany. */
  findMany: any[];
  /** Row (or undefined) returned by db.query.confessions.findFirst. */
  findFirst: any | undefined;
  /** Rows returned by the select().from().where() count query. */
  selectRows: any[];
  analytics: any;
  insights: any;
  /** When set, db.transaction throws this instead of running the callback. */
  transactionError: unknown | null;
  /** When set, db.query.confessions.findMany throws this (a plain error path). */
  findManyError: unknown | null;
  /** Captures the values passed to tx.insert(table).values(...). */
  insertedConfession: any | null;
  insertedMedia: any[] | null;
  /** Captures status-history rows inserted via tx.insert(...).values(...). */
  insertedHistory: any[];
  /** Captures the values passed to tx.update(table).set(...). */
  updatedConfession: any | null;
  updateWhere: unknown;
  updateRows: { id: string }[] | null;
  /** Rows returned by db.query.confessionStatusHistory.findMany. */
  historyRows: any[];
}

export const dbState: DbState = {
  findMany: [],
  findFirst: undefined,
  selectRows: [{ count: 0 }],
  analytics: undefined,
  insights: undefined,
  transactionError: null,
  findManyError: null,
  insertedConfession: null,
  insertedMedia: null,
  insertedHistory: [],
  updatedConfession: null,
  updateWhere: null,
  updateRows: null,
  historyRows: []
};

/** Reset all db state to defaults between tests. */
export const resetDbState = () => {
  dbState.findMany = [];
  dbState.findFirst = undefined;
  dbState.selectRows = [{ count: 0 }];
  dbState.analytics = undefined;
  dbState.insights = undefined;
  dbState.transactionError = null;
  dbState.findManyError = null;
  dbState.insertedConfession = null;
  dbState.insertedMedia = null;
  dbState.insertedHistory = [];
  dbState.updatedConfession = null;
  dbState.updateWhere = null;
  dbState.updateRows = null;
  dbState.historyRows = [];
};

// A transaction `tx` whose insert(...).values(...).returning() echoes back the
// inserted rows (mimicking Postgres RETURNING). Inserts are routed by shape:
// arrays → media; objects with `toStatus` → status history; other objects →
// the confession. `update(...).set(...).where().returning()` captures the patch.
const recordInsert = (vals: any) => {
  if (Array.isArray(vals)) {
    if (vals[0] && 'toStatus' in vals[0]) {
      dbState.insertedHistory.push(...vals);
      return vals;
    }
    dbState.insertedMedia = vals;
    return vals.map((value) => ({ createdAt: new Date(), ...value }));
  }
  if (vals && typeof vals === 'object' && 'toStatus' in vals) {
    dbState.insertedHistory.push(vals);
    return [vals];
  }
  dbState.insertedConfession = vals;
  return [{ createdAt: new Date(), updatedAt: new Date(), ...vals }];
};

let featureDb: any;
/** Optional feature-specific driver; existing confession fixtures keep their original behavior. */
export function setFeatureDb(driver?: any) {
  featureDb = driver;
}
const makeTx = () =>
  featureDb ?? {
    insert: (_table: unknown) => ({
      values: (vals: any) => ({
        returning: async () => recordInsert(vals),
        // createConfession's history insert has no `.returning()`; support a bare await.
        then: (resolve: (v: any) => void) => resolve(recordInsert(vals))
      })
    }),
    update: (_table: unknown) => ({
      set: (vals: any) => {
        dbState.updatedConfession = vals;
        return {
          where: (cond: unknown) => {
            dbState.updateWhere = cond;
            return { returning: async () => dbState.updateRows ?? [{ ...vals }] };
          }
        };
      }
    })
  };

// Drizzle helpers passed to the relational `orderBy` callback. We invoke the
// callback so the (m, { asc }) => [...] lambdas in the source are executed and
// counted by coverage; the return value itself is irrelevant to the fake.
const orderByHelpers = { asc: (col: unknown) => col, desc: (col: unknown) => col };
const mediaColumns = { position: 'position' };

const runRelational = (args: any, rows: any) => {
  if (typeof args?.with?.media?.orderBy === 'function') args.with.media.orderBy(mediaColumns, orderByHelpers);
  args?.orderBy; // top-level orderBy is a value array in source, nothing to call
  return rows;
};

const fakeDb = {
  insert: (table: unknown) => featureDb.insert(table),
  update: (table: unknown) => featureDb.update(table),
  delete: (table: unknown) => featureDb.delete(table),
  execute: async () => ({ rows: [{ analytics: dbState.analytics, insights: dbState.insights }] }),
  query: {
    confessions: {
      findMany: mock(async (args: unknown) => {
        if (dbState.findManyError) throw dbState.findManyError;
        return runRelational(args, dbState.findMany);
      }),
      findFirst: async (args: unknown) => runRelational(args, dbState.findFirst)
    },
    confessionStatusHistory: {
      findMany: async (args: unknown) => runRelational(args, dbState.historyRows)
    }
  },
  select: (_cols: unknown) =>
    featureDb?.select(_cols) ?? {
      from: (_table: unknown) => ({
        where: async (_cond: unknown) => dbState.selectRows
      })
    },
  transaction: async (cb: (tx: ReturnType<typeof makeTx>) => Promise<any>) => {
    if (dbState.transactionError) throw dbState.transactionError;
    return cb(makeTx());
  }
};

mock.module('@/lib/db/orm', () => ({ default: fakeDb }));

// =========================================================================
// Cloudinary npm SDK mock (the real src/lib/cloudinary.ts runs on top of it).
// =========================================================================
export interface CloudinaryState {
  signature: string;
  /** resource() result keyed by publicId; `null`/missing → throw (not found). */
  resources: Record<string, any>;
  /** upload_stream responses, consumed in order; missing entries get defaults. */
  uploadResponses: any[];
  /** When set, upload_stream calls back with this error. */
  uploadError: unknown | null;
  /** When true, every delete_resources call rejects (to cover the catch). */
  deleteRejects: boolean;
}

export const cloudinaryState: CloudinaryState = {
  signature: 'sig-123',
  resources: {},
  uploadResponses: [],
  uploadError: null,
  deleteRejects: false
};

export const resetCloudinaryState = () => {
  cloudinaryState.signature = 'sig-123';
  cloudinaryState.resources = {};
  cloudinaryState.uploadResponses = [];
  cloudinaryState.uploadError = null;
  cloudinaryState.deleteRejects = false;
};

export const apiSignRequest = mock((_params: any, _secret: string) => cloudinaryState.signature);
export const apiResource = mock(async (publicId: string, _opts: any) => {
  const res = cloudinaryState.resources[publicId];
  if (!res) throw new Error('not found');
  return res;
});
export const apiDeleteResources = mock(async (_ids: string[], _opts: any) => {
  if (cloudinaryState.deleteRejects) throw new Error('delete failed');
  return { deleted: {} };
});
export const apiUploadStream = mock((opts: any, cb: (err?: unknown, res?: any) => void) => {
  const chunks: Buffer[] = [];

  return new Writable({
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk));
      done();
    },
    final(done) {
      if (cloudinaryState.uploadError) {
        cb(cloudinaryState.uploadError);
        done();
        return;
      }

      const idx = apiUploadStream.mock.calls.length;
      const response = cloudinaryState.uploadResponses.shift() ?? {
        public_id: `upload-${idx}`,
        secure_url: `https://cdn/upload-${idx}`,
        format: opts.resource_type === 'video' ? 'mp4' : 'jpg',
        width: 100,
        height: 100,
        bytes: Buffer.concat(chunks).length,
        duration: undefined
      };
      cb(undefined, response);
      done();
    }
  });
});
export const cloudinaryConfig = mock((_cfg: any) => undefined);

mock.module('cloudinary', () => ({
  v2: {
    config: cloudinaryConfig,
    utils: { api_sign_request: apiSignRequest },
    api: { resource: apiResource, delete_resources: apiDeleteResources },
    uploader: { upload_stream: apiUploadStream }
  }
}));

// =========================================================================
// Silent logger.
// =========================================================================
export const loggerMock = {
  info: mock(() => {}),
  warn: mock(() => {}),
  error: mock(() => {})
};
mock.module('@/configs/logger.config', () => ({ default: loggerMock }));

// =========================================================================
// Deterministic auth guard: 401 unless `x-test-auth: ok` is present.
// =========================================================================
// A guard factory shared by `authenticated` and `authorized`: 401 unless the
// `x-test-auth: ok` marker is present. The role argument is accepted but not
// enforced here — Better Auth's admin plugin does the real role check, and the
// staff service is mocked, so the marker alone is enough to exercise routes.
const testGuard = (name: string) =>
  new Elysia({ name }).guard({
    beforeHandle: ({ request }: { request: Request }) => {
      if (request.headers.get('x-test-auth') !== 'ok') {
        return status(401, { message: 'Unauthorized' });
      }
    }
  });

// `authenticated` also resolves a fake session, mirroring the real guard
// (auth-guard.ts), so routes reading `session.sub` work under test.
const authenticatedGuard = (_options?: { allowIncompleteOnboarding?: boolean }) =>
  testGuard('test.auth.guard.authenticated')
    .resolve(({ request }) => ({
      session: {
        sub: 'test-user',
        onboardingCompleted: true,
        roles: (request.headers.get('x-test-role') ?? 'admin').split(',').map((role) => role.trim())
      }
    }))
    .as('scoped');

mock.module('@/lib/auth-guard', () => ({
  authenticated: authenticatedGuard,
  authorized: (...roles: string[]) =>
    new Elysia({ name: 'test.auth.guard.authorized.' + roles.join('.') })
      .use(authenticatedGuard())
      .onBeforeHandle(({ session }) => {
        if (!session.roles.some((role) => roles.includes(role))) return status(403, { message: 'Forbidden' });
      })
      .as('scoped')
}));

// =========================================================================
// Better Auth mock. The staff module imports `auth` from @/lib/auth, which
// otherwise connects to Postgres / remote JWKS at import time. The fake
// `auth.api.*` methods echo back the call args (so the service layer can be
// asserted) and resolve state-driven values; set `authState.error` to make the
// next call throw a real APIError (covers the module's onError mapping).
// =========================================================================
import { APIError } from 'better-auth/api';

export interface AuthState {
  /** Default value returned by every auth.api.* method (overridable per call below). */
  result: any;
  /** When set, the next auth.api.* call throws this instead of resolving. */
  error: unknown | null;
  /** Response headers signInEmail resolves with (set-auth-token / set-auth-jwt). */
  loginHeaders: Record<string, string>;
}

export const authState: AuthState = { result: { ok: true }, error: null, loginHeaders: {} };

export const resetAuthState = () => {
  authState.result = { ok: true };
  authState.error = null;
  authState.loginHeaders = {};
};

/** Build an APIError with a numeric statusCode, as Better Auth would throw. */
export const makeApiError = (statusCode = 403, message = 'Forbidden') => new APIError(statusCode as any, { message });

/** One mock per admin-plugin method the staff service calls. */
const makeApiMethod = () =>
  mock(async (args: any) => {
    if (authState.error) throw authState.error;
    // Echo the args alongside the canned result so tests can assert forwarding.
    return { ...authState.result, __args: args };
  });

/**
 * signInEmail is called with `returnHeaders: true`, so it resolves to
 * `{ headers, response }`. `authState.loginHeaders` scripts the response
 * headers (set-auth-token / set-auth-jwt) the route forwards.
 */
const makeSignInMethod = () =>
  mock(async (args: any) => {
    if (authState.error) throw authState.error;
    return {
      headers: new Headers(authState.loginHeaders),
      response: { ...authState.result, __args: args }
    };
  });

export const authApi = {
  listUsers: makeApiMethod(),
  getUser: makeApiMethod(),
  createUser: makeApiMethod(),
  adminUpdateUser: makeApiMethod(),
  removeUser: makeApiMethod(),
  setRole: makeApiMethod(),
  listUserSessions: makeApiMethod(),
  revokeUserSession: makeApiMethod(),
  revokeUserSessions: makeApiMethod(),
  // Current-user auth (auth module).
  signInEmail: makeSignInMethod(),
  signOut: makeApiMethod(),
  getSession: makeApiMethod(),
  getToken: makeApiMethod(),
  listSessions: makeApiMethod(),
  revokeSession: makeApiMethod()
};

export const resetAuthApi = () => {
  for (const fn of Object.values(authApi)) fn.mockClear();
};

export enum Role {
  STAFF = 'staff',
  ADMIN = 'admin'
}

mock.module('@/lib/auth', () => ({
  auth: { api: authApi },
  Role,
  betterAuthView: () => undefined,
  generateOpenAPISchema: async () => ({})
}));
