import { Module } from '@nestjs/common';
import { ThirdPartyNoticesController } from './third-party-notices.controller.js';

/** The api image's third-party notices at `/api/third-party-notices.txt`, open to anyone (ADR 0155). */
@Module({ controllers: [ThirdPartyNoticesController] })
export class ThirdPartyNoticesModule {}
