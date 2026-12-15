import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { HEADERS } from '@app/contracts';

import { AppModule } from './app.module.ts';
import { config, createClients } from './setup.ts';

const app = await NestFactory.create<NestExpressApplication>(
  AppModule.forRoot(config, createClients()),
);
app.enableCors({
  origin: config.corsOrigin,
  allowedHeaders: ['Content-Type', HEADERS.userId, HEADERS.idempotencyKey],
  exposedHeaders: [HEADERS.retryAfter, HEADERS.instance],
});
app.use(
  (
    _request: unknown,
    response: { setHeader(name: string, value: string): void },
    next: () => void,
  ) => {
    response.setHeader(HEADERS.instance, config.instanceId);
    next();
  },
);
app.enableShutdownHooks();
await app.listen(config.port, '0.0.0.0');
new Logger('Api').log(`${config.instanceId} listening on port ${config.port}`);
