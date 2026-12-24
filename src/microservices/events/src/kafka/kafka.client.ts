import { Kafka, logLevel } from 'kafkajs';

export function parseBrokers(raw: string | undefined): string[] {
  const brokers = (raw ?? '')
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);

  return brokers.length > 0 ? brokers : ['localhost:9092'];
}

export function createKafkaClient(): Kafka {
  return new Kafka({
    clientId: 'cinemaabyss-events-service',
    brokers: parseBrokers(process.env.KAFKA_BROKERS),
    connectionTimeout: 5000,
    requestTimeout: 10000,
    retry: {
      retries: 1,
      initialRetryTime: 300,
      maxRetryTime: 1000,
    },
    logLevel: logLevel.ERROR,
  });
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
