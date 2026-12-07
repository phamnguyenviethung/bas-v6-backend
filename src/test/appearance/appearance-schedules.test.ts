import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { siteAppearance, siteThemeSchedules } from '@/lib/db/schema';
import { appearanceModule } from '@/modules/appearance/appearance.module';
import {
  AppearanceError,
  defaultAppearance,
  rangesOverlap,
  resolveFromSchedules,
  validateScheduleInput,
  type ScheduleWindow
} from '@/modules/appearance/appearance.rules';
import { resetDbState, setFeatureDb } from '../setup';

const at = (iso: string) => new Date(iso);
const xmas: ScheduleWindow = {
  id: 's1',
  label: 'Giáng sinh',
  themeId: 'xmas',
  decorEnabled: true,
  effectsEnabled: true,
  startsAt: at('2026-12-20T00:00:00Z'),
  endsAt: at('2026-12-26T00:00:00Z')
};
const spring: ScheduleWindow = {
  ...xmas,
  id: 's2',
  label: 'Tết cổ truyền',
  themeId: 'tet',
  effectsEnabled: true,
  startsAt: at('2027-02-01T00:00:00Z'),
  endsAt: at('2027-02-10T00:00:00Z')
};
const newYear: ScheduleWindow = {
  ...xmas,
  id: 's3',
  label: 'Tết Tây',
  themeId: 'new-year',
  effectsEnabled: true,
  startsAt: at('2026-12-31T00:00:00Z'),
  endsAt: at('2027-01-03T00:00:00Z')
};
const fallback = { themeId: 'default' as const, decorEnabled: false, effectsEnabled: false };

describe('resolveFromSchedules', () => {
  test('uses the admin default with no expiry when nothing is scheduled', () => {
    expect(resolveFromSchedules(fallback, [], at('2026-12-01T00:00:00Z'))).toEqual({
      ...fallback,
      source: 'default',
      label: null,
      activeUntil: null
    });
  });

  test('uses the default until the next schedule starts', () => {
    const resolved = resolveFromSchedules(fallback, [xmas, spring], at('2026-12-01T00:00:00Z'));
    expect(resolved.source).toBe('default');
    expect(resolved.activeUntil).toEqual(xmas.startsAt);
  });

  test('applies a running schedule until it ends', () => {
    const resolved = resolveFromSchedules(fallback, [xmas, spring], at('2026-12-24T12:00:00Z'));
    expect(resolved).toEqual({
      themeId: 'xmas',
      decorEnabled: true,
      effectsEnabled: true,
      source: 'schedule',
      label: 'Giáng sinh',
      activeUntil: xmas.endsAt
    });
  });

  test('is inclusive at the start and exclusive at the end', () => {
    expect(resolveFromSchedules(fallback, [xmas], xmas.startsAt).source).toBe('schedule');
    const atEnd = resolveFromSchedules(fallback, [xmas, spring], xmas.endsAt);
    expect(atEnd.source).toBe('default');
    expect(atEnd.activeUntil).toEqual(spring.startsAt);
  });
});

describe('schedule validation', () => {
  test('adjacent ranges do not overlap, intersecting ones do', () => {
    expect(rangesOverlap(xmas, { startsAt: xmas.endsAt, endsAt: spring.endsAt })).toBe(false);
    expect(rangesOverlap(xmas, { startsAt: at('2026-12-25T00:00:00Z'), endsAt: spring.endsAt })).toBe(true);
  });

  test('rejects empty ranges, invalid effects and long labels', () => {
    const base = { ...defaultAppearance, startsAt: xmas.startsAt, endsAt: xmas.endsAt };
    expect(() => validateScheduleInput(base)).not.toThrow();
    expect(() =>
      validateScheduleInput({ ...base, themeId: 'new-year', decorEnabled: true, effectsEnabled: true })
    ).not.toThrow();
    expect(() =>
      validateScheduleInput({ ...base, themeId: 'tet', decorEnabled: true, effectsEnabled: true })
    ).not.toThrow();
    expect(() => validateScheduleInput({ ...base, endsAt: base.startsAt })).toThrow(AppearanceError);
    expect(() => validateScheduleInput({ ...base, effectsEnabled: true })).toThrow(
      'Effects require a seasonal theme with decorations'
    );
    expect(() =>
      validateScheduleInput({ ...base, themeId: 'new-year', decorEnabled: false, effectsEnabled: true })
    ).toThrow('Effects require a seasonal theme with decorations');
    expect(() => validateScheduleInput({ ...base, themeId: 'tet', decorEnabled: false, effectsEnabled: true })).toThrow(
      'Effects require a seasonal theme with decorations'
    );
    expect(() => validateScheduleInput({ ...base, label: 'x'.repeat(81) })).toThrow(AppearanceError);
  });
});

let rows: Map<unknown, any[]>;
let inserted: any[];
function chain(result: () => any[]) {
  const node: any = {};
  for (const method of ['from', 'where', 'orderBy', 'limit', 'for', 'innerJoin', 'set', 'values', 'returning'])
    node[method] = (arg: unknown) => {
      if (method === 'from') node.table = arg;
      if (method === 'values') inserted.push(arg);
      return node;
    };
  node.then = (resolve: any, reject: any) => Promise.resolve(result.call(node)).then(resolve, reject);
  return node;
}
beforeEach(() => {
  resetDbState();
  inserted = [];
  rows = new Map<unknown, any[]>([
    [siteAppearance, []],
    [siteThemeSchedules, []]
  ]);
  setFeatureDb({
    execute: async () => ({ rows: [] }),
    select: () => {
      const node = chain(function (this: any) {
        return this.table === siteThemeSchedules || this.table === siteAppearance
          ? rows.get(this.table)!
          : [{ id: 'admin' }];
      });
      return node;
    },
    insert: () => chain(() => inserted.map((value) => ({ createdAt: new Date(), updatedAt: new Date(), ...value }))),
    update: () => chain(() => []),
    delete: () => chain(() => [])
  });
});
afterEach(() => setFeatureDb());

const admin = { 'x-test-auth': 'ok', 'x-test-role': 'none', 'x-test-permissions': '', 'x-test-super-admin': 'true' };
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = admin) =>
  appearanceModule.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    })
  );
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const draft = {
  themeId: 'xmas',
  decorEnabled: true,
  effectsEnabled: true,
  label: 'Noel',
  startsAt: future(1),
  endsAt: future(3)
};

describe('theme schedule API', () => {
  test('public appearance reports the source and when it expires', async () => {
    rows.set(siteThemeSchedules, [{ ...xmas, startsAt: at(future(-1)), endsAt: at(future(1)) }]);
    const res = await call('GET', '/site-appearance', undefined, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body).toMatchObject({ themeId: 'xmas', source: 'schedule', label: 'Giáng sinh' });
    expect(typeof body.activeUntil).toBe('string');
  });

  test('one schedule drives both apps', async () => {
    rows.set(siteThemeSchedules, [{ ...xmas, startsAt: at(future(-1)), endsAt: at(future(1)) }]);
    const res = await call('GET', '/dashboard-appearance', undefined, {});
    expect(((await res.json()) as any).source).toBe('schedule');
  });

  test('creates a non-overlapping schedule', async () => {
    const res = await call('POST', '/admin/appearance/schedules', draft);
    expect(res.status).toBe(201);
    expect(inserted[0]).toMatchObject({
      themeId: 'xmas',
      label: 'Noel',
      createdBy: 'test-user'
    });
  });

  test('creates and resolves new-year and tet schedules', async () => {
    const createNewYear = await call('POST', '/admin/appearance/schedules', {
      ...draft,
      themeId: 'new-year',
      label: 'Tết Tây',
      startsAt: future(4),
      endsAt: future(6)
    });
    expect(createNewYear.status).toBe(201);
    const createTet = await call('POST', '/admin/appearance/schedules', {
      ...draft,
      themeId: 'tet',
      label: 'Tết cổ truyền',
      startsAt: future(7),
      endsAt: future(10)
    });
    expect(createTet.status).toBe(201);

    rows.set(siteThemeSchedules, [{ ...newYear, startsAt: at(future(-1)), endsAt: at(future(1)) }]);
    expect(await (await call('GET', '/site-appearance', undefined, {})).json()).toMatchObject({
      themeId: 'new-year',
      source: 'schedule',
      label: 'Tết Tây'
    });

    rows.set(siteThemeSchedules, [{ ...spring, startsAt: at(future(-1)), endsAt: at(future(1)) }]);
    expect(await (await call('GET', '/site-appearance', undefined, {})).json()).toMatchObject({
      themeId: 'tet',
      source: 'schedule',
      label: 'Tết cổ truyền'
    });
  });

  test('409 with the conflicting schedule when ranges overlap', async () => {
    rows.set(siteThemeSchedules, [{ id: 's1', label: 'Giáng sinh', startsAt: at(future(2)), endsAt: at(future(5)) }]);
    const res = await call('POST', '/admin/appearance/schedules', draft);
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).conflict).toMatchObject({ id: 's1', label: 'Giáng sinh' });
    expect(inserted).toHaveLength(0);
  });

  test('422 when the range is empty or already over', async () => {
    expect((await call('POST', '/admin/appearance/schedules', { ...draft, endsAt: draft.startsAt })).status).toBe(422);
    expect(
      (
        await call('POST', '/admin/appearance/schedules', {
          ...draft,
          startsAt: future(-3),
          endsAt: future(-1)
        })
      ).status
    ).toBe(422);
  });

  test('404 when updating or deleting a missing schedule', async () => {
    expect((await call('PATCH', '/admin/appearance/schedules/missing', draft)).status).toBe(404);
    expect((await call('DELETE', '/admin/appearance/schedules/missing')).status).toBe(404);
  });

  test('schedule routes require a super admin', async () => {
    expect((await call('GET', '/admin/appearance/schedules', undefined, {})).status).toBe(401);
    const staff = { 'x-test-auth': 'ok', 'x-test-role': 'staff', 'x-test-super-admin': 'false' };
    expect((await call('POST', '/admin/appearance/schedules', draft, staff)).status).toBe(403);
    expect(inserted).toHaveLength(0);
  });
});
