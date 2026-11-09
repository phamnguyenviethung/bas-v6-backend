import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestAuthContext {
  authorization?: string | null;
  cookie?: string | null;
  apiKey?: string | null;
}

export const authContextStorage = new AsyncLocalStorage<RequestAuthContext>();

export function getRequestContext(): RequestAuthContext | undefined {
  return authContextStorage.getStore();
}
