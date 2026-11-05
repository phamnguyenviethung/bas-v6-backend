export function classificationConfig(env: Record<string, string | undefined> = process.env) {
  const environment = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'staging', 'production'].includes(environment)) throw new Error('Unsupported NODE_ENV');
  function number(key: string, fallback: number, min: number, max: number, integer = false) {
    const value = env[key] === undefined ? fallback : Number(env[key]);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
      throw new Error(`Invalid ${key}`);
    return value;
  }
  return {
    environment,
    prefix: `bas:v6:${environment}`,
    redisUrl: env.REDIS_URL,
    apiKey: env.OPENROUTER_API_KEY,
    model: env.OPENROUTER_MODEL || 'openai/gpt-6-luna-decisions',
    fallbackModel:
      env.OPENROUTER_FALLBACK_MODEL === undefined
        ? 'typesafe/jev-1.14'
        : env.OPENROUTER_FALLBACK_MODEL.trim() || undefined,
    threshold: number('CFS_CATEGORY_THRESHOLD', 0.7, 0, 1),
    concurrency: number('CFS_CLASSIFICATION_CONCURRENCY', 2, 1, 100, true),
    timeoutMs: number('CFS_CLASSIFICATION_TIMEOUT_MS', 30000, 100, 300000, true),
    attempts: number('CFS_CLASSIFICATION_ATTEMPTS', 3, 1, 10, true)
  };
}
export type ClassificationConfig = ReturnType<typeof classificationConfig>;
