import { expect, test } from 'bun:test';
import {
  presentConfessionStatus,
  presentHistoryActor,
  presentPublicConfession,
  statusActor
} from '@/modules/confession/confession-presentation';
import { getConfessionStatusHistory, listConfessionsByVisitor } from '@/modules/confession/confession.service';
import { dbState, resetDbState } from '../setup';

const createdAt = new Date('2026-11-04T01:00:00Z');
const entry = {
  fromStatus: 'pending' as const,
  toStatus: 'published' as const,
  changedBy: 'private-user-id',
  createdAt,
  staff: { nickname: 'Mây' }
};
test('current status uses audit time and live nickname without exposing the raw audit relation', () => {
  const row = { id: 'c1', status: 'published' as const, updatedAt: new Date(), statusHistory: [entry] };
  const result = presentConfessionStatus(row);
  expect(result.statusAppliedAt).toEqual(createdAt);
  expect(result.statusAppliedBy).toEqual({ kind: 'staff', nickname: 'Mây' });
  expect(result).not.toHaveProperty('statusHistory');
  const renamed = { ...row, statusHistory: [{ ...entry, staff: { nickname: 'Nắng' } }] };
  expect(presentConfessionStatus(renamed).statusAppliedBy.nickname).toBe('Nắng');
  expect(presentHistoryActor(entry)).not.toHaveProperty('staff');
});
test('current status exposes the reason of the change that applied it, never a stale one', () => {
  const rejected = { ...entry, toStatus: 'rejected' as const, reason: '  Spam  ' };
  expect(presentConfessionStatus({ status: 'rejected', statusHistory: [rejected] }).statusReason).toBe('Spam');
  expect(
    presentConfessionStatus({ status: 'rejected', statusHistory: [{ ...rejected, reason: '  ' }] }).statusReason
  ).toBeNull();
  expect(presentConfessionStatus({ status: 'published', statusHistory: [rejected] }).statusReason).toBeNull();
  expect(presentConfessionStatus({ status: 'rejected' }).statusReason).toBeNull();
});
test('creation, missing history, mismatched history and deleted staff have truthful fallbacks', () => {
  expect(statusActor({ ...entry, fromStatus: null, changedBy: null })).toEqual({ kind: 'system', nickname: null });
  expect(statusActor({ ...entry, staff: null })).toEqual({ kind: 'staff', nickname: null });
  expect(statusActor({ ...entry, changedBy: null })).toEqual({ kind: 'unknown', nickname: null });
  expect(statusActor({ ...entry, staff: { nickname: '' } }).nickname).toBeNull();
  for (const statusHistory of [undefined, [], [{ ...entry, toStatus: 'hidden' as const }]]) {
    const result = presentConfessionStatus({ status: 'published', statusHistory });
    expect(result.statusAppliedAt).toBeNull();
    expect(result.statusAppliedBy.kind).toBe('unknown');
  }
});
test('mine and moderation history return enriched metadata with no additional staff identity', async () => {
  resetDbState();
  dbState.findMany = [
    { id: 'mine', status: 'published', statusHistory: [entry], cursorCreatedAt: createdAt.toISOString() }
  ];
  const page = await listConfessionsByVisitor({ visitorId: 'mine-visitor' });
  expect(page.items[0]?.statusAppliedBy.nickname).toBe('Mây');
  expect(JSON.stringify(page)).not.toContain('private-user-id');
  dbState.findFirst = { id: 'mine' };
  dbState.historyRows = [entry];
  expect((await getConfessionStatusHistory('mine'))[0]?.actor.nickname).toBe('Mây');
  resetDbState();
});
test('presentPublicConfession keeps only public display fields and staff nickname', () => {
  const full = {
    id: 'pub-1',
    content: 'Hello',
    status: 'published' as const,
    statusAppliedAt: createdAt,
    statusAppliedBy: { kind: 'staff' as const, nickname: 'Mây' },
    mediaCount: 1,
    visitorId: 'visitor-secret',
    ipHash: 'ip-secret',
    userAgent: 'UA-secret',
    createdAt,
    updatedAt: createdAt,
    categories: [{ id: 'c1', name: 'Internal', isActive: true }],
    media: [
      {
        id: 'm1',
        confessionId: 'pub-1',
        type: 'image' as const,
        publicId: 'cld/secret',
        url: 'https://cdn/a.jpg',
        format: 'jpg',
        width: 100,
        height: 100,
        bytes: 512,
        duration: null,
        position: 0,
        createdAt
      }
    ]
  };
  expect(presentPublicConfession(full)).toEqual({
    id: 'pub-1',
    content: 'Hello',
    status: 'published',
    statusAppliedAt: createdAt,
    statusAppliedBy: { kind: 'staff', nickname: 'Mây' },
    createdAt,
    media: [{ id: 'm1', type: 'image', url: 'https://cdn/a.jpg', bytes: 512, position: 0 }]
  });
});
