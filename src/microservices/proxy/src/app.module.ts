import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { HealthController } from './health.controller';
import { ProxyMiddleware } from './proxy.middleware';
import { PROXY_CONFIG, loadProxyConfig } from './proxy.config';
import { ProxyService } from './proxy.service';

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: PROXY_CONFIG,
      useFactory: () => loadProxyConfig(process.env),
    },
    ProxyService,
    ProxyMiddleware,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(ProxyMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
