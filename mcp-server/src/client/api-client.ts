import { getConfig, type McpConfig } from '../config.js';
import { getRequestContext } from './context.js';
import type {
  AIHighlight,
  Category,
  ConfessionHistoryEntry,
  ConfessionStatus,
  ModerationConfession,
  ModerationPage,
  ModerationSummary,
  PendingInsights,
  StaffMe
} from './types.js';

export class BasApiClient {
  private config: McpConfig;
  private cookieJar: Map<string, string> = new Map();
  private isAuthenticating: boolean = false;

  constructor(customConfig?: Partial<McpConfig>) {
    this.config = { ...getConfig(), ...customConfig };
    if (this.config.sessionCookie) {
      this.parseAndStoreCookies(this.config.sessionCookie);
    }
  }

  private parseAndStoreCookies(cookieHeader: string | string[]) {
    const list = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader];
    for (const line of list) {
      const parts = line.split(';');
      for (const part of parts) {
        const trimmed = part.trim();
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed.slice(eqIdx + 1).trim();
          const lowerKey = key.toLowerCase();
          if (!['expires', 'max-age', 'path', 'domain', 'samesite', 'httponly', 'secure'].includes(lowerKey)) {
            this.cookieJar.set(key, val);
          }
        }
      }
    }
  }

  private getCookieHeaderString(): string {
    return Array.from(this.cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  public async login(): Promise<void> {
    if (this.isAuthenticating) return;
    this.isAuthenticating = true;
    try {
      const { adminEmail, adminPassword, apiBaseUrl } = this.config;
      if (!adminEmail || !adminPassword) {
        throw new Error('BAS_ADMIN_EMAIL and BAS_ADMIN_PASSWORD must be configured for fallback bot authentication.');
      }

      const response = await fetch(`${apiBaseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          email: adminEmail,
          password: adminPassword
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Login failed with status ${response.status}: ${errText || response.statusText}`);
      }

      const setCookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') || ''];
      for (const cookie of setCookies) {
        if (cookie) this.parseAndStoreCookies(cookie);
      }
    } finally {
      this.isAuthenticating = false;
    }
  }

  private async ensureAuthenticated(): Promise<void> {
    // If request carries user context (cookie or authorization header), pass through to backend
    const ctx = getRequestContext();
    if (ctx?.cookie || ctx?.authorization || this.config.authToken) return;

    // Fallback: bot credentials for local/CLI sessions
    const hasSessionCookie = Array.from(this.cookieJar.keys()).some((k) => k.includes('better-auth.session_token'));
    if (!hasSessionCookie) {
      await this.login();
    }
  }

  public async request<T>(endpoint: string, options: RequestInit = {}, retryOnAuthFailure: boolean = true): Promise<T> {
    await this.ensureAuthenticated();

    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/json');

    const ctx = getRequestContext();
    if (ctx?.cookie) {
      // Forward the exact web internal session cookie from logged-in staff member
      headers.set('Cookie', ctx.cookie);
    } else if (ctx?.authorization) {
      // Forward Bearer token from web internal staff member
      headers.set('Authorization', ctx.authorization);
    } else if (this.config.authToken) {
      headers.set('Authorization', `Bearer ${this.config.authToken}`);
    } else {
      const cookieStr = this.getCookieHeaderString();
      if (cookieStr) {
        headers.set('Cookie', cookieStr);
      }
    }

    if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const url = endpoint.startsWith('http') ? endpoint : `${this.config.apiBaseUrl}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers
    });

    // Update any fresh cookies from response (in bot mode)
    if (!ctx?.cookie && !ctx?.authorization) {
      const setCookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') || ''];
      for (const cookie of setCookies) {
        if (cookie) this.parseAndStoreCookies(cookie);
      }
    }

    // Handle 401 Unauthorized
    if (response.status === 401) {
      if (ctx?.cookie || ctx?.authorization) {
        throw new Error(
          'Phiên làm việc của nhân sự đã hết hạn hoặc không hợp lệ (401 Unauthorized). Vui lòng đăng nhập lại vào Web Dashboard.'
        );
      }
      if (retryOnAuthFailure && !this.config.authToken) {
        this.cookieJar.clear();
        await this.login();
        return this.request<T>(endpoint, options, false);
      }
    }

    // Handle 403 Forbidden
    if (response.status === 403) {
      let forbiddenMsg = 'Bạn không có quyền thực hiện thao tác này (403 Forbidden).';
      try {
        const errorJson = (await response.json()) as Record<string, any>;
        if (errorJson?.message) forbiddenMsg = `${errorJson.message} (403)`;
      } catch {
        // ignore
      }
      throw new Error(forbiddenMsg);
    }

    if (!response.ok) {
      let errorMessage = `API request failed: ${response.status} ${response.statusText}`;
      try {
        const errorJson = (await response.json()) as Record<string, any>;
        if (errorJson?.message) {
          errorMessage = `${errorJson.message} (${response.status})`;
        } else {
          errorMessage = `${JSON.stringify(errorJson)} (${response.status})`;
        }
      } catch {
        const text = await response.text();
        if (text) errorMessage = `${text} (${response.status})`;
      }
      throw new Error(errorMessage);
    }

    return (await response.json()) as T;
  }

  // --- Confession Moderation Endpoints ---

  public async getModerationSummary(): Promise<ModerationSummary> {
    return this.request<ModerationSummary>('/api/admin/confessions/summary');
  }

  public async listConfessions(
    query: {
      cursor?: string;
      limit?: number;
      status?: string;
      search?: string;
    } = {}
  ): Promise<ModerationPage> {
    const params = new URLSearchParams();
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    if (query.status && query.status !== 'all') params.set('status', query.status);
    if (query.search?.trim()) params.set('search', query.search.trim());

    const qs = params.toString();
    return this.request<ModerationPage>(`/api/admin/confessions${qs ? `?${qs}` : ''}`);
  }

  public async getConfession(id: string): Promise<ModerationConfession> {
    return this.request<ModerationConfession>(`/api/admin/confessions/${encodeURIComponent(id)}`);
  }

  public async approveConfessions(ids: string[]): Promise<{ approvedIds: string[] }> {
    return this.request<{ approvedIds: string[] }>('/api/admin/confessions/approve', {
      method: 'POST',
      body: JSON.stringify({ ids })
    });
  }

  public async updateConfessionStatus(
    id: string,
    status: ConfessionStatus,
    reason?: string
  ): Promise<ModerationConfession> {
    return this.request<ModerationConfession>(`/api/admin/confessions/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        reason: reason?.trim() || undefined
      })
    });
  }

  public async getConfessionHistory(id: string): Promise<ConfessionHistoryEntry[]> {
    return this.request<ConfessionHistoryEntry[]>(`/api/admin/confessions/${encodeURIComponent(id)}/history`);
  }

  public async getPendingInsights(): Promise<PendingInsights> {
    return this.request<PendingInsights>('/api/admin/confessions/pending-insights');
  }

  public async requestAiHighlight(id: string): Promise<AIHighlight> {
    return this.request<AIHighlight>(`/api/admin/confessions/${encodeURIComponent(id)}/ai-highlight`, {
      method: 'POST'
    });
  }

  public async retryClassification(id: string): Promise<{ accepted: boolean }> {
    return this.request<{ accepted: boolean }>(
      `/api/admin/confessions/${encodeURIComponent(id)}/classification/retry`,
      {
        method: 'POST'
      }
    );
  }

  public async listCategories(query: { search?: string; isActive?: boolean } = {}): Promise<{
    categories: Category[];
  }> {
    const params = new URLSearchParams();
    if (query.search) params.set('search', query.search);
    if (query.isActive !== undefined) params.set('isActive', String(query.isActive));

    const qs = params.toString();
    return this.request<{ categories: Category[] }>(`/api/admin/confession-categories${qs ? `?${qs}` : ''}`);
  }

  public async updateConfessionCategories(id: string, categoryIds: string[]): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>(`/api/admin/confessions/${encodeURIComponent(id)}/categories`, {
      method: 'PUT',
      body: JSON.stringify({ categoryIds })
    });
  }

  public async getStaffMe(): Promise<StaffMe> {
    return this.request<StaffMe>('/api/staff/me');
  }
}
