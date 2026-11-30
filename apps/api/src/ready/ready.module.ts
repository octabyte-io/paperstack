import { Module } from '@nestjs/common';
import { ReadyController } from './ready.controller.js';
import { ReadyService } from './ready.service.js';

@Module({ controllers: [ReadyController], providers: [ReadyService] })
export class ReadyModule {}
