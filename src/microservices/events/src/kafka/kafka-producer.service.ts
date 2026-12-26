import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Producer } from 'kafkajs';
import { createKafkaClient, sleep } from './kafka.client';
import { KafkaPublisher, PublishResult } from './kafka.types';

@Injectable()
export class KafkaProducerService
  implements KafkaPublisher, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(KafkaProducerService.name);
  private readonly producer: Producer;

  constructor() {
    this.producer = createKafkaClient().producer();
  }

  async onModuleInit(): Promise<void> {
    const deadline = Date.now() + 60_000;

    for (;;) {
      try {
        await this.producer.connect();
        return;
      } catch (error) {
        if (Date.now() >= deadline) {
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`waiting for Kafka producer: ${message}`);
        await sleep(2000);
      }
    }
  }

  async publish(
    topic: string,
    key: string,
    value: string,
  ): Promise<PublishResult> {
    const [record] = await this.producer.send({
      topic,
      acks: -1,
      messages: [{ key, value }],
    });

    if (!record || record.errorCode !== 0 || record.partition === undefined) {
      throw new Error(`Kafka did not acknowledge event for topic ${topic}`);
    }

    return {
      partition: record.partition,
      offset: Number(record.baseOffset ?? record.offset ?? 0),
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.producer.disconnect().catch(() => undefined);
  }
}
