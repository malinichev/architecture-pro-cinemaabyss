import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Consumer } from 'kafkajs';
import { createKafkaClient, sleep } from './kafka.client';
import { EVENT_TOPIC_LIST } from './kafka.types';

@Injectable()
export class KafkaConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaConsumerService.name);
  private readonly consumer: Consumer;
  private stopped = false;

  constructor() {
    this.consumer = createKafkaClient().consumer({
      groupId: 'cinemaabyss-events-service',
    });
  }

  onModuleInit(): void {
    void this.start();
  }

  private async start(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.consumer.connect();
        await this.consumer.subscribe({
          topics: [...EVENT_TOPIC_LIST],
          fromBeginning: true,
        });
        await this.consumer.run({
          eachMessage: async ({ topic, partition, message }) => {
            this.logMessage(topic, partition, message.offset, message.value);
          },
        });
        return;
      } catch (error) {
        if (this.stopped) {
          return;
        }
        const text = error instanceof Error ? error.message : String(error);
        this.logger.error(`event consumer error: ${text}`);
        await sleep(2000);
      }
    }
  }

  private logMessage(
    topic: string,
    partition: number,
    offset: string,
    value: Buffer | null,
  ): void {
    const raw = value?.toString() ?? '';

    try {
      const event = JSON.parse(raw) as {
        id?: string;
        type?: string;
      };
      this.logger.log(
        `event consumed: topic=${topic} partition=${partition} offset=${offset} ` +
          `id=${event.id} type=${event.type} payload=${raw}`,
      );
    } catch {
      this.logger.warn(
        `event consumed: topic=${topic} partition=${partition} offset=${offset} ` +
          `raw=${JSON.stringify(raw)} (invalid JSON)`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    await this.consumer.disconnect().catch(() => undefined);
  }
}
