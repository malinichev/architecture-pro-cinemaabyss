import { Inject, Injectable } from '@nestjs/common';
import { PROXY_CONFIG, ProxyConfig } from './proxy.config';

export type BackendName = 'monolith' | 'movies' | 'events';

@Injectable()
export class ProxyService {
  private requestCounter = 0;

  constructor(@Inject(PROXY_CONFIG) private readonly config: ProxyConfig) {}

  backendFor(path: string): BackendName {
    if (path === '/api/movies/health') {
      return 'movies';
    }
    if (path === '/api/movies' || path.startsWith('/api/movies/')) {
      return this.shouldUseMovies() ? 'movies' : 'monolith';
    }
    if (path === '/api/events' || path.startsWith('/api/events/')) {
      return 'events';
    }
    return 'monolith';
  }

  private shouldUseMovies(): boolean {
    if (!this.config.gradualMigration) {
      return true;
    }
    if (this.config.moviesMigrationPercent <= 0) {
      return false;
    }
    if (this.config.moviesMigrationPercent >= 100) {
      return true;
    }

    this.requestCounter = (this.requestCounter + 1) % 100;
    return (
      (this.requestCounter * this.config.moviesMigrationPercent) % 100 <
      this.config.moviesMigrationPercent
    );
  }
}
