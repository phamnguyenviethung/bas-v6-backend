import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { beforeEach, expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import { createMcpApi, McpAccessError } from '@/modules/mcp/mcp.api';
import { faqDocToText, faqTextToDoc } from '@/modules/mcp/mcp.faq-text';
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
  expect(text(summary)).toContain('"total":3');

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

const ADMIN_TOOLS = [
  'create_category',
  'update_category',
  'delete_category',
  'list_staff',
  'get_staff',
  'create_staff',
  'update_staff',
  'set_staff_roles',
  'delete_staff',
  'import_staff',
  'list_roles',
  'create_role',
  'update_role',
  'delete_role',
  'get_appearance',
  'set_appearance',
  'list_theme_schedules',
  'create_theme_schedule',
  'update_theme_schedule',
  'delete_theme_schedule'
];
const CONTENT_TOOLS = [
  'retry_classification',
  'get_moderation_analytics',
  'list_feedback',
  'get_feedback_summary',
  'list_faqs',
  'upsert_faq',
  'delete_faq',
  'list_permissions'
];

test('hides Super Admin tools from regular staff but keeps permission-gated tools', async () => {
  const client = await connect(staffHeaders());
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  expect(names).toEqual(expect.arrayContaining(CONTENT_TOOLS));
  for (const name of ADMIN_TOOLS) expect(names).not.toContain(name);
  await client.close();
});

test('exposes every admin tool to a Super Admin session', async () => {
  const client = await connect({ ...staffHeaders(), 'x-test-super-admin': 'true' });
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([...ADMIN_TOOLS, ...CONTENT_TOOLS]));
  expect(tools.find((tool) => tool.name === 'delete_staff')?.annotations?.destructiveHint).toBe(true);
  expect(tools.find((tool) => tool.name === 'list_staff')?.annotations?.readOnlyHint).toBe(true);
  await client.close();
});

test('feedback and FAQ tools require their own permissions', async () => {
  const client = await connect(staffHeaders('confessions:manage'));
  const feedback = await client.callTool({ name: 'list_feedback', arguments: {} });
  expect(feedback.isError).toBe(true);
  expect(text(feedback)).toContain('feedback:read');
  const faqs = await client.callTool({ name: 'list_faqs', arguments: {} });
  expect(faqs.isError).toBe(true);
  expect(text(faqs)).toContain('content:manage');
  await client.close();
});

test('rejects effects on the default theme before touching the database', async () => {
  const client = await connect({ ...staffHeaders(), 'x-test-super-admin': 'true' });
  const result = await client.callTool({
    name: 'set_appearance',
    arguments: { themeId: 'default', decorEnabled: true, effectsEnabled: true }
  });
  expect(result.isError).toBe(true);
  expect(text(result)).toContain('Effects require');
  await client.close();
});

test('the API layer refuses Super Admin operations for regular staff', async () => {
  const api = createMcpApi({
    sub: 'u1',
    roles: ['staff'],
    permissions: ['confessions:manage', 'content:manage', 'feedback:read'],
    isSuperAdmin: false,
    onboardingCompleted: true
  });
  for (const call of [
    () => api.listStaff({}),
    () => api.saveCategory(undefined, { name: 'x' }),
    () => api.deleteCategory('c1'),
    () => api.listRoles(),
    () => api.getAppearance('confessions'),
    () => api.deleteSchedule('s1')
  ])
    await expect(call()).rejects.toBeInstanceOf(McpAccessError);
});

test('converts plain-text FAQ answers to TipTap documents and back', () => {
  const doc = faqTextToDoc('Dòng 1\nDòng 2\n\nĐoạn 2');
  expect(doc).toEqual({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Dòng 1' }, { type: 'hardBreak' }, { type: 'text', text: 'Dòng 2' }]
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Đoạn 2' }] }
    ]
  });
  expect(faqDocToText(doc)).toBe('Dòng 1\nDòng 2\n\nĐoạn 2');
});

test('hides unexpected internal errors from the agent', async () => {
  dbState.transactionError = new Error('Failed query: select secret_column from feedback');
  const client = await connect(staffHeaders('feedback:read'));
  const result = await client.callTool({ name: 'list_feedback', arguments: {} });
  expect(result.isError).toBe(true);
  expect(text(result)).not.toContain('secret_column');
  expect(text(result)).toContain('Lỗi hệ thống');
  await client.close();
});

test('treats whitespace-only lines as paragraph breaks in FAQ answers', () => {
  expect(faqTextToDoc('A  \n   \nB').content).toEqual([
    { type: 'paragraph', content: [{ type: 'text', text: 'A' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'B' }] }
  ]);
});
