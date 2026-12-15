import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { config, createClients } from './setup.ts';
import { WorkerModule } from './worker.module.ts';

const app = await NestFactory.createApplicationContext(
  WorkerModule.forRoot(config, createClients()),
);
app.enableShutdownHooks();
