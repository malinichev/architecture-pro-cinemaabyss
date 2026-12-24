import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PROXY_CONFIG, ProxyConfig } from './proxy.config';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.enableShutdownHooks();
  const config = app.get<ProxyConfig>(PROXY_CONFIG);

  await app.listen(config.port);
  Logger.log(
    `proxy-service listening on :${config.port} ` +
      `(gradual=${config.gradualMigration}, movies=${config.moviesMigrationPercent}%)`,
    'Bootstrap',
  );
}

void bootstrap();
