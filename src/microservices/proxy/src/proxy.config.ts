export const PROXY_CONFIG = Symbol('PROXY_CONFIG');

export interface ProxyConfig {
  port: number;
  monolithUrl: string;
  moviesUrl: string;
  eventsUrl: string;
  gradualMigration: boolean;
  moviesMigrationPercent: number;
}

type Env = Record<string, string | undefined>;

export function loadProxyConfig(env: Env): ProxyConfig {
  const port = parseIntEnv('PORT', env.PORT, 8000, 1, 65535);

  return {
    port,
    monolithUrl: parseHttpUrl('MONOLITH_URL', env.MONOLITH_URL, 'http://localhost:8080'),
    moviesUrl: parseHttpUrl(
      'MOVIES_SERVICE_URL',
      env.MOVIES_SERVICE_URL,
      'http://localhost:8081',
    ),
    eventsUrl: parseHttpUrl(
      'EVENTS_SERVICE_URL',
      env.EVENTS_SERVICE_URL,
      'http://localhost:8082',
    ),
    gradualMigration: parseBoolean('GRADUAL_MIGRATION', env.GRADUAL_MIGRATION, true),
    moviesMigrationPercent: parseIntEnv(
      'MOVIES_MIGRATION_PERCENT',
      env.MOVIES_MIGRATION_PERCENT,
      0,
      0,
      100,
    ),
  };
}

function parseHttpUrl(name: string, raw: string | undefined, fallback: string): string {
  const value = raw?.trim() || fallback;
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL, got "${value}"`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${name} must use http or https, got "${url.protocol}"`);
  }

  return value;
}

function parseBoolean(name: string, raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  switch (raw.trim().toLowerCase()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      throw new Error(`${name} must be a boolean, got "${raw}"`);
  }
}

function parseIntEnv(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  if (!/^[+-]?\d+$/.test(raw.trim())) {
    throw new Error(`${name} must be an integer, got "${raw}"`);
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}, got ${value}`);
  }

  return value;
}
