import { Inject, Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { RequestHandler, createProxyMiddleware } from 'http-proxy-middleware';
import { ServerResponse } from 'node:http';
import { PROXY_CONFIG, ProxyConfig } from './proxy.config';
import { BackendName, ProxyService } from './proxy.service';

@Injectable()
export class ProxyMiddleware implements NestMiddleware {
  private readonly logger = new Logger(ProxyMiddleware.name);
  private readonly proxies: Record<BackendName, RequestHandler>;

  constructor(
    private readonly proxyService: ProxyService,
    @Inject(PROXY_CONFIG) config: ProxyConfig,
  ) {
    this.proxies = {
      monolith: this.createProxy('monolith', config.monolithUrl),
      movies: this.createProxy('movies', config.moviesUrl),
      events: this.createProxy('events', config.eventsUrl),
    };
  }

  use(req: Request, res: Response, next: NextFunction): void {
    // The proxy's own liveness endpoint is served by HealthController.
    if (req.path === '/health') {
      next();
      return;
    }

    const backend = this.proxyService.backendFor(req.path);
    this.logger.log(`${req.method} ${req.originalUrl} -> ${backend}`);

    void Promise.resolve(this.proxies[backend](req, res, next)).catch(next);
  }

  private createProxy(backend: BackendName, target: string): RequestHandler {
    return createProxyMiddleware({
      target,
      changeOrigin: true,
      xfwd: true,
      on: {
        error: (error, req, res) => {
          this.logger.error(`${req.method} ${req.url} -> ${backend}: ${error.message}`);
          this.writeBadGateway(res);
        },
      },
    });
  }

  private writeBadGateway(target: unknown): void {
    if (target instanceof ServerResponse) {
      if (!target.headersSent) {
        target.writeHead(502, { 'Content-Type': 'application/json' });
      }
      target.end(JSON.stringify({ error: 'upstream service is unavailable' }));
      return;
    }

    if (typeof (target as { destroy?: () => void }).destroy === 'function') {
      (target as { destroy: () => void }).destroy();
    }
  }
}
