import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

// Load .env from current directory or project root
loadDotenv({ path: resolve(process.cwd(), '.env') });
loadDotenv({ path: resolve(process.cwd(), '../bas-v6-backend/.env.local') });

export interface McpConfig {
  apiBaseUrl: string;
  adminEmail?: string;
  adminPassword?: string;
  sessionCookie?: string;
  authToken?: string;
}

export function getConfig(): McpConfig {
  return {
    apiBaseUrl: process.env.BAS_API_BASE_URL || process.env.API_BASE_URL || 'http://localhost:3344',
    adminEmail: process.env.BAS_ADMIN_EMAIL || process.env.ADMIN_EMAIL || 'mcp-moderator@bas.local',
    adminPassword: process.env.BAS_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'McpModeratorSecret123!',
    sessionCookie: process.env.BAS_SESSION_COOKIE || process.env.SESSION_COOKIE,
    authToken: process.env.BAS_AUTH_TOKEN || process.env.AUTH_TOKEN
  };
}
