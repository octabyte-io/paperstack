import { Module } from '@nestjs/common';
import { BrakeModule } from '../brake/brake.module.js';
import { EmailController } from './email.controller.js';
import { EmailService } from './email.service.js';

/** The organization's email settings screen: the settings in use and the test email. */
@Module({ imports: [BrakeModule], controllers: [EmailController], providers: [EmailService] })
export class EmailModule {}
