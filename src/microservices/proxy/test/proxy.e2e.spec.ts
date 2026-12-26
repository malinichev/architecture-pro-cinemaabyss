import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PROXY_CONFIG, ProxyConfig } from '../src/proxy.config';

type CapturedRequest = {
  method: string;
  path: string;
  query: string;
  body: string;
};

type StubBackend = {
  url: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
};

async function startStub(responseBody: string): Promise<StubBackend> {
  const requests: CapturedRequest[] = [];
  const server: Server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push({
      method: req.method ?? '',
      path: url.pathname,
      query: url.search.replace(/^\?/, ''),
      body,
    });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(responseBody);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

function makeConfig(
  monolith: StubBackend,
  movies: StubBackend,
  events: StubBackend,
  gradualMigration = true,
  moviesMigrationPercent = 50,
): ProxyConfig {
  return {
    port: 8000,
    monolithUrl: monolith.url,
    moviesUrl: movies.url,
    eventsUrl: events.url,
    gradualMigration,
    moviesMigrationPercent,
  };
}

async function createApp(config: ProxyConfig): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PROXY_CONFIG)
    .useValue(config)
    .compile();

  const app = moduleRef.createNestApplication({ bodyParser: false });
  await app.init();
  return app;
}

describe('Proxy Service (e2e)', () => {
  let app: INestApplication | undefined;
  let stubs: StubBackend[] = [];

  async function setup(
    options: {
      gradualMigration?: boolean;
      moviesMigrationPercent?: number;
      monolithResponse?: string;
      moviesResponse?: string;
      eventsResponse?: string;
    } = {},
  ) {
    const monolith = await startStub(options.monolithResponse ?? '{"source":"monolith"}');
    const movies = await startStub(options.moviesResponse ?? '{"source":"movies"}');
    const events = await startStub(options.eventsResponse ?? '{"source":"events"}');
    stubs.push(monolith, movies, events);

    app = await createApp(
      makeConfig(
        monolith,
        movies,
        events,
        options.gradualMigration ?? true,
        options.moviesMigrationPercent ?? 50,
      ),
    );

    return { monolith, movies, events };
  }

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await Promise.all(stubs.map((stub) => stub.close()));
    stubs = [];
  });

  it('GET /health answers without calling a backend', async () => {
    const { monolith, movies, events } = await setup();

    const response = await request(app!.getHttpServer()).get('/health');

    expect(response.status).toBe(200);
    expect(response.text).toBe('Strangler Fig Proxy is healthy');
    expect(monolith.requests).toHaveLength(0);
    expect(movies.requests).toHaveLength(0);
    expect(events.requests).toHaveLength(0);
  });

  it('routes 50 percent of /api/movies traffic to the new service', async () => {
    const { monolith, movies } = await setup({ moviesMigrationPercent: 50 });

    for (let i = 0; i < 10; i += 1) {
      const response = await request(app!.getHttpServer()).get('/api/movies?limit=5');
      expect(response.status).toBe(200);
    }

    expect(monolith.requests).toHaveLength(5);
    expect(movies.requests).toHaveLength(5);
    for (const backend of [monolith, movies]) {
      for (const captured of backend.requests) {
        expect(captured.method).toBe('GET');
        expect(captured.path).toBe('/api/movies');
        expect(captured.query).toBe('limit=5');
      }
    }
  });

  it.each([
    { percent: 0, monolith: 4, movies: 0 },
    { percent: 100, monolith: 0, movies: 4 },
  ])(
    'routes percentage boundary: percent=$percent goes to monolith=$monolith, movies=$movies',
    async ({ percent, monolith: expectedMonolith, movies: expectedMovies }) => {
      const { monolith, movies } = await setup({ moviesMigrationPercent: percent });

      for (let i = 0; i < 4; i += 1) {
        const response = await request(app!.getHttpServer()).get('/api/movies');
        expect(response.status).toBe(200);
      }

      expect(monolith.requests).toHaveLength(expectedMonolith);
      expect(movies.requests).toHaveLength(expectedMovies);
    },
  );

  it('sends all /api/movies traffic to the new service when gradual migration is disabled', async () => {
    const { monolith, movies } = await setup({
      gradualMigration: false,
      moviesMigrationPercent: 0,
    });

    for (let i = 0; i < 3; i += 1) {
      const response = await request(app!.getHttpServer()).get('/api/movies');
      expect(response.status).toBe(200);
    }

    expect(monolith.requests).toHaveLength(0);
    expect(movies.requests).toHaveLength(3);
  });

  it('sends non-migrated routes to the monolith and preserves the POST body', async () => {
    const { monolith, movies } = await setup({ moviesMigrationPercent: 100 });

    await request(app!.getHttpServer()).get('/api/users').expect(200);
    await request(app!.getHttpServer()).get('/api/payments').expect(200);
    await request(app!.getHttpServer()).get('/api/subscriptions').expect(200);
    await request(app!.getHttpServer())
      .post('/api/users')
      .send({ username: 'reader' })
      .expect(200);

    expect(movies.requests).toHaveLength(0);
    expect(monolith.requests).toHaveLength(4);
    expect(monolith.requests[3].body).toBe('{"username":"reader"}');
  });

  it('sends /api/events routes to the events service', async () => {
    const { monolith, movies, events } = await setup({ moviesMigrationPercent: 0 });

    for (const path of [
      '/api/events/health',
      '/api/events/movie',
      '/api/events/user',
      '/api/events/payment',
    ]) {
      const response = await request(app!.getHttpServer()).post(path).send({ action: 'viewed' });
      expect(response.status).toBe(200);
    }

    expect(events.requests).toHaveLength(4);
    expect(monolith.requests).toHaveLength(0);
    expect(movies.requests).toHaveLength(0);
  });

  it('always sends /api/movies/health to the movies service', async () => {
    const { monolith, movies } = await setup({ moviesMigrationPercent: 0 });

    await request(app!.getHttpServer()).get('/api/movies/health').expect(200);

    expect(movies.requests.map((entry) => entry.path)).toEqual(['/api/movies/health']);
    expect(monolith.requests).toHaveLength(0);
  });

  it('returns a JSON 502 when the selected backend is unavailable', async () => {
    const monolith = await startStub('{}');
    const movies = await startStub('[]');
    const events = await startStub('{}');
    stubs.push(movies, events);
    await monolith.close();

    app = await createApp(
      makeConfig(monolith, movies, events, true, 0),
    );

    const response = await request(app!.getHttpServer()).get('/api/users');

    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'upstream service is unavailable' });
  });
});
