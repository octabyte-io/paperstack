import { Module } from '@nestjs/common';
import { PublicOpenApiFileController } from './public-openapi-file.controller.js';

@Module({ controllers: [PublicOpenApiFileController] })
export class OpenApiModule {}
