import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { beforeEach, expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import { mcpModule } from '@/modules/mcp/mcp.module';
import { dbState, resetDbState } from '../setup';

const app = new Elysia().use(mcpModule);
const staffHeaders = (permissions?: string): Record<string, string> => ({
  'x-test-auth': 'ok',
  'x-test-role': 'staff',
  ...(permissions === undefined ? {} : { 'x-test-permissions': permissions })
});

const connect = async (headers: Record<string, string>) => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      requestInit: { headers },
      fetch: ((input: Request | URL | string, init?: RequestInit) =>
        app.handle(new Request(input as string, init))) as typeof fetch
    })
  );
  return client;
};
const text = (result: Awaited<ReturnType<Client['callTool']>>) =>
  (result.content as { text: string }[]).map((part) => part.text).join('\n');

beforeEach(resetDbState);

test('rejects anonymous requests and accounts that have not finished onboarding', async () => {
  const post = (headers: Record<string, string>) =>
    app.handle(new Request('http://localhost/mcp', { method: 'POST', headers, body: '{}' }));
  expect((await post({})).status).toBe(401);
  expect((await post({ ...staffHeaders(), 'x-test-onboarding': 'false' })).status).toBe(403);
});

test('accepts the personal key from the apiKey header instead of Authorization', async () => {
  const post = (headers: Record<string, string>) =>
    app.handle(new Request('http://localhost/mcp', { method: 'POST', headers, body: '{}' }));
  expect((await post({ apiKey: 'cfs_pat_wrong' })).status).toBe(401);
  expect((await post({ apiKey: 'cfs_pat_test' })).status).not.toBe(401);
  const client = await connect({ apiKey: 'cfs_pat_test' });
  expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  await client.close();
});

test('lists the moderation tools for a staff session', async () => {
  const client = await connect(staffHeaders());
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(['get_moderation_summary', 'list_confessions', 'approve_confessions', 'check_auth_status'])
  );
  await client.close();
});

test('serves two independent clients concurrently', async () => {
  const [a, b] = await Promise.all([connect(staffHeaders()), connect(staffHeaders())]);
  expect((await a.listTools()).tools.length).toBeGreaterThan(0);
  expect((await b.listTools()).tools.length).toBeGreaterThan(0);
  await Promise.all([a.close(), b.close()]);
});

test('read-only staff can read but not change moderation state', async () => {
  dbState.selectRows = [{ total: 3, pending: 1, published: 1, hidden: 1, rejected: 0 }];
  const client = await connect(staffHeaders('confessions:read'));

  const summary = await client.callTool({ name: 'get_moderation_summary', arguments: {} });
  expect(summary.isError).toBeFalsy();
  expect(text(summary)).toContain('"total": 3');

  for (const [name, args] of [
    ['approve_confessions', { ids: ['c1'] }],
    ['reject_confession', { id: 'c1', reason: 'spam' }],
    ['update_confession_status', { id: 'c1', status: 'hidden' }],
    ['update_confession_categories', { id: 'c1', categoryIds: [] }],
    ['request_ai_highlight', { id: 'c1' }]
  ] as const) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('confessions:manage');
  }
  expect(dbState.insertedHistory ?? []).toHaveLength(0);
  await client.close();
});

test('staff without any grant cannot read confessions', async () => {
  const client = await connect(staffHeaders(''));
  const result = await client.callTool({ name: 'list_confessions', arguments: {} });
  expect(result.isError).toBe(true);
  expect(text(result)).toContain('confessions:read');
  await client.close();
});
