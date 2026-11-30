import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { logoMaxSizeBytes } from './logo-limit.js';
import { LogoService } from './logo.service.js';
import { OrganizationController } from './organization.controller.js';
import { OrganizationService } from './organization.service.js';

/** The organization's own settings: name, slug and logo. */
@Module({
  imports: [
    // A logo is read into memory (multer's default) to convert it; the size limit's second check,
    // for requests that don't announce their length, keeps that small.
    MulterModule.register({ limits: { files: 1, fields: 0, fileSize: logoMaxSizeBytes } }),
  ],
  controllers: [OrganizationController],
  providers: [OrganizationService, LogoService],
})
export class OrganizationModule {}
