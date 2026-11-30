export function highlightConfig(env: Record<string, string | undefined> = process.env) {
  const timeoutMs = env.CFS_HIGHLIGHT_TIMEOUT_MS === undefined ? 30000 : Number(env.CFS_HIGHLIGHT_TIMEOUT_MS);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300000)
    throw new Error('Invalid CFS_HIGHLIGHT_TIMEOUT_MS');
  return {
    apiKey: env.OPENROUTER_API_KEY,
    model: env.OPENROUTER_HIGHLIGHT_MODEL || 'openai/gpt-6-luna',
    fallbackModel:
      env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL === undefined
        ? 'google/gemini-2.5-flash-lite'
        : env.OPENROUTER_HIGHLIGHT_FALLBACK_MODEL.trim() || undefined,
    timeoutMs
  };
}
export type HighlightConfig = ReturnType<typeof highlightConfig>;
