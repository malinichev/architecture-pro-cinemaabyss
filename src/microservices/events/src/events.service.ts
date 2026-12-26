import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  MovieEventDto,
  PaymentEventDto,
  UserEventDto,
} from './events.dto';
import {
  EVENT_TOPICS,
  KAFKA_PUBLISHER,
  KafkaPublisher,
} from './kafka/kafka.types';

export type EventType = keyof typeof EVENT_TOPICS;

export type EventEnvelope<TPayload = unknown> = {
  id: string;
  type: EventType;
  timestamp: string;
  payload: TPayload;
};

export type EventResponse<TPayload = unknown> = {
  status: 'success';
  partition: number;
  offset: number;
  event: EventEnvelope<TPayload>;
};

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @Inject(KAFKA_PUBLISHER) private readonly publisher: KafkaPublisher,
  ) {}

  createMovie(dto: MovieEventDto): Promise<EventResponse<MovieEventDto>> {
    return this.createEvent('movie', dto);
  }

  createUser(dto: UserEventDto): Promise<EventResponse<UserEventDto>> {
    return this.createEvent('user', dto);
  }

  createPayment(dto: PaymentEventDto): Promise<EventResponse<PaymentEventDto>> {
    return this.createEvent('payment', dto);
  }

  private async createEvent<TPayload>(
    type: EventType,
    payload: TPayload,
  ): Promise<EventResponse<TPayload>> {
    const event: EventEnvelope<TPayload> = {
      id: randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      payload,
    };

    try {
      const result = await this.publisher.publish(
        EVENT_TOPICS[type],
        event.id,
        JSON.stringify(event),
      );

      return {
        status: 'success',
        partition: result.partition,
        offset: result.offset,
        event,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `event publish failed: topic=${EVENT_TOPICS[type]} type=${type}: ${message}`,
      );
      throw new InternalServerErrorException('failed to publish event');
    }
  }
}
