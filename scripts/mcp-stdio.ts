#!/usr/bin/env bun
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from '../src/modules/mcp/mcp.server';
import { loadStaffAccess } from '../src/lib/staff-access';
import db from '../src/lib/db/orm';
import { staffProfiles } from '../src/lib/db/schema/staff-schema';
import { users } from '../src/lib/db/schema/auth-schema';
import { eq } from 'drizzle-orm';

function fail(message: string): never {
  console.error(`[BAS Dashboard MCP] ${message}`);
  process.exit(1);
}

async function main() {
  const apiKey = process.env.MCP_API_KEY;
  let userId: string | null = null;

  if (apiKey?.startsWith('cfs_pat_')) {
    const [staff] = await db
      .select({ userId: staffProfiles.userId })
      .from(staffProfiles)
      .where(eq(staffProfiles.mcpApiKey, apiKey));
    userId = staff?.userId ?? null;
    if (!userId) fail('MCP_API_KEY does not match any staff account');
  }

  const email = process.env.BAS_ADMIN_EMAIL;
  if (!userId && email) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    userId = u?.id ?? null;
    if (!userId) fail(`BAS_ADMIN_EMAIL ${email} does not match any account`);
  }

  if (!userId) {
    const [admin] = await db.select({ userId: staffProfiles.userId }).from(staffProfiles).limit(1);
    userId = admin?.userId ?? null;
  }

  if (!userId) {
    console.error('No staff account found to run MCP stdio server');
    process.exit(1);
  }

  const session = await loadStaffAccess(userId);
  if (!session) {
    console.error('Staff account not authorized');
    process.exit(1);
  }

  console.error(`[BAS Dashboard MCP] Acting as ${userId}${session.isSuperAdmin ? ' (Super Admin)' : ''}`);
  const server = createMcpServer(session);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[BAS Dashboard MCP] Server running on stdio');
}

main().catch((err) => {
  console.error('[BAS Dashboard MCP] Fatal error:', err);
  process.exit(1);
});
