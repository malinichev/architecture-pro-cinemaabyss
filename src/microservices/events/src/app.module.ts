import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { KafkaConsumerService } from './kafka/kafka-consumer.service';
import { KafkaProducerService } from './kafka/kafka-producer.service';
import { KAFKA_PUBLISHER } from './kafka/kafka.types';

@Module({
  controllers: [EventsController],
  providers: [
    EventsService,
    KafkaProducerService,
    KafkaConsumerService,
    {
      provide: KAFKA_PUBLISHER,
      useExisting: KafkaProducerService,
    },
  ],
})
export class AppModule {}
