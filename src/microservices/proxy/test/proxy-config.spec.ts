import { loadProxyConfig } from '../src/proxy.config';

describe('loadProxyConfig', () => {
  it('reads configuration from environment variables', () => {
    const config = loadProxyConfig({
      PORT: '9000',
      MONOLITH_URL: 'http://monolith:8080',
      MOVIES_SERVICE_URL: 'http://movies:8081',
      EVENTS_SERVICE_URL: 'http://events:8082',
      GRADUAL_MIGRATION: 'false',
      MOVIES_MIGRATION_PERCENT: '25',
    });

    expect(config).toEqual({
      port: 9000,
      monolithUrl: 'http://monolith:8080',
      moviesUrl: 'http://movies:8081',
      eventsUrl: 'http://events:8082',
      gradualMigration: false,
      moviesMigrationPercent: 25,
    });
  });

  it('uses safe local defaults when variables are not set', () => {
    const config = loadProxyConfig({});

    expect(config).toEqual({
      port: 8000,
      monolithUrl: 'http://localhost:8080',
      moviesUrl: 'http://localhost:8081',
      eventsUrl: 'http://localhost:8082',
      gradualMigration: true,
      moviesMigrationPercent: 0,
    });
  });

  it.each(['-1', '101', 'abc'])('rejects invalid migration percent %s', (percent) => {
    expect(() => loadProxyConfig({ MOVIES_MIGRATION_PERCENT: percent })).toThrow(
      'MOVIES_MIGRATION_PERCENT',
    );
  });

  it('rejects a non-boolean GRADUAL_MIGRATION value', () => {
    expect(() => loadProxyConfig({ GRADUAL_MIGRATION: 'sometimes' })).toThrow(
      'GRADUAL_MIGRATION',
    );
  });

  it('rejects a URL that is not absolute HTTP(S)', () => {
    expect(() => loadProxyConfig({ MONOLITH_URL: 'monolith:8080' })).toThrow(
      'MONOLITH_URL',
    );
    expect(() => loadProxyConfig({ MOVIES_SERVICE_URL: 'ftp://movies' })).toThrow(
      'MOVIES_SERVICE_URL',
    );
  });
});
