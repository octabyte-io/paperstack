import { Module } from '@nestjs/common';
import { ApiDocsController } from './api-docs.controller.js';

/** The API docs page at `/api/docs` (see the ADR on API docs being open to anyone). */
@Module({ controllers: [ApiDocsController] })
export class ApiDocsModule {}
