export const KAFKA_PUBLISHER = Symbol('KAFKA_PUBLISHER');

export type PublishResult = {
  partition: number;
  offset: number;
};

export interface KafkaPublisher {
  publish(topic: string, key: string, value: string): Promise<PublishResult>;
}

export const EVENT_TOPICS = {
  movie: 'movie-events',
  user: 'user-events',
  payment: 'payment-events',
} as const;

export const EVENT_TOPIC_LIST = Object.values(EVENT_TOPICS);
