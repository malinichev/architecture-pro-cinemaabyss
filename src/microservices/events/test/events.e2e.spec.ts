import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { EventsController } from '../src/events.controller';
import { EventsService } from '../src/events.service';
import { KAFKA_PUBLISHER, KafkaPublisher } from '../src/kafka/kafka.types';
import { createValidationPipe } from '../src/validation';

type PublishedCall = {
  topic: string;
  key: string;
  value: string;
};

function createFakePublisher() {
  const calls: PublishedCall[] = [];
  const publish = jest.fn(
    async (topic: string, key: string, value: string) => {
      calls.push({ topic, key, value });
      return { partition: 7, offset: 42 };
    },
  );

  return {
    publisher: { publish } as KafkaPublisher,
    publish,
    calls,
  };
}

async function createTestApp(publisher: KafkaPublisher): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [EventsController],
    providers: [EventsService, { provide: KAFKA_PUBLISHER, useValue: publisher }],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(createValidationPipe());
  await app.init();
  return app;
}

describe('Events Service (e2e)', () => {
  let app: INestApplication;
  let fake: ReturnType<typeof createFakePublisher>;

  beforeEach(async () => {
    fake = createFakePublisher();
    app = await createTestApp(fake.publisher);
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/events/health reports healthy', async () => {
    const response = await request(app.getHttpServer()).get('/api/events/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: true });
  });

  it.each([
    {
      name: 'movie',
      path: '/api/events/movie',
      topic: 'movie-events',
      eventType: 'movie',
      body: {
        movie_id: 1,
        title: 'Inception',
        action: 'viewed',
        user_id: 2,
        rating: 8.5,
        genres: ['Sci-Fi'],
        description: 'A dream heist',
      },
    },
    {
      name: 'user',
      path: '/api/events/user',
      topic: 'user-events',
      eventType: 'user',
      body: {
        user_id: 2,
        username: 'alice',
        email: 'alice@example.com',
        action: 'registered',
        timestamp: '2026-01-02T03:04:05Z',
      },
    },
    {
      name: 'payment',
      path: '/api/events/payment',
      topic: 'payment-events',
      eventType: 'payment',
      body: {
        payment_id: 3,
        user_id: 2,
        amount: 9.99,
        status: 'completed',
        timestamp: '2026-01-02T03:04:05Z',
        method_type: 'credit_card',
      },
    },
  ])(
    'POST $path validates and publishes a $name event envelope',
    async ({ path, topic, eventType, body }) => {
      const response = await request(app.getHttpServer()).post(path).send(body);

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('success');
      expect(response.body.partition).toBe(7);
      expect(response.body.offset).toBe(42);
      expect(response.body.event).toMatchObject({
        type: eventType,
        payload: body,
      });
      expect(typeof response.body.event.id).toBe('string');
      expect(Number.isNaN(Date.parse(response.body.event.timestamp))).toBe(false);

      expect(fake.publish).toHaveBeenCalledTimes(1);
      expect(fake.calls[0].topic).toBe(topic);
      expect(fake.calls[0].key).toBe(response.body.event.id);

      const envelope = JSON.parse(fake.calls[0].value);
      expect(envelope).toMatchObject({
        id: response.body.event.id,
        type: eventType,
        payload: body,
      });
    },
  );

  it.each([
    ['invalid JSON', '/api/events/movie', '{'],
    ['empty body', '/api/events/movie', ''],
    [
      'movie missing id',
      '/api/events/movie',
      { title: 'X', action: 'viewed' },
    ],
    [
      'movie missing title',
      '/api/events/movie',
      { movie_id: 1, action: 'viewed' },
    ],
    [
      'movie empty action',
      '/api/events/movie',
      { movie_id: 1, title: 'X', action: '' },
    ],
    [
      'movie wrong id type',
      '/api/events/movie',
      { movie_id: '1', title: 'X', action: 'viewed' },
    ],
    [
      'user missing user_id',
      '/api/events/user',
      { action: 'registered', timestamp: '2026-01-02T03:04:05Z' },
    ],
    [
      'user invalid timestamp',
      '/api/events/user',
      { user_id: 2, action: 'registered', timestamp: 'yesterday' },
    ],
    [
      'payment missing amount',
      '/api/events/payment',
      {
        payment_id: 3,
        user_id: 2,
        status: 'completed',
        timestamp: '2026-01-02T03:04:05Z',
      },
    ],
    [
      'payment invalid timestamp',
      '/api/events/payment',
      {
        payment_id: 3,
        user_id: 2,
        amount: 9.99,
        status: 'completed',
        timestamp: '2026-01-02',
      },
    ],
    [
      'payment missing status',
      '/api/events/payment',
      {
        payment_id: 3,
        user_id: 2,
        amount: 9.99,
        timestamp: '2026-01-02T03:04:05Z',
      },
    ],
  ])(
    'returns 400 for invalid input: %s',
    async (_name, path, body: string | object) => {
      const requestBuilder = request(app.getHttpServer()).post(path);
      const response =
        typeof body === 'string'
          ? await requestBuilder.set('Content-Type', 'application/json').send(body)
          : await requestBuilder.send(body);

      expect(response.status).toBe(400);
      expect(fake.publish).not.toHaveBeenCalled();
      expect(response.body.error).toBeTruthy();
    },
  );

  it('returns 500 when Kafka rejects the publish call', async () => {
    const failingPublisher: KafkaPublisher = {
      publish: jest.fn().mockRejectedValue(new Error('kafka is unavailable')),
    };
    const failingApp = await createTestApp(failingPublisher);

    try {
      const response = await request(failingApp.getHttpServer())
        .post('/api/events/movie')
        .send({ movie_id: 1, title: 'Inception', action: 'viewed' });

      expect(response.status).toBe(500);
      expect(response.body.error).toBeTruthy();
    } finally {
      await failingApp.close();
    }
  });

  it('returns 404 for an unknown path', async () => {
    const response = await request(app.getHttpServer()).get('/unknown');
    expect(response.status).toBe(404);
  });
});
