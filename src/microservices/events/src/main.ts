import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createValidationPipe } from './validation';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(createValidationPipe());

  const port = Number(process.env.PORT ?? 8082);
  await app.listen(port);
  Logger.log(`events-service listening on :${port}`, 'Bootstrap');
}

void bootstrap();
