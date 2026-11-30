import { type DynamicModule, Module } from '@nestjs/common';
import {
  defaultMailTimeouts,
  MAIL_SETTINGS,
  MAIL_TIMEOUTS,
  MailSender,
  type MailSettings,
} from './mail-sender.js';

@Module({})
export class MailModule {
  /** Makes the one {@link MailSender} and the email settings in use available to every module. */
  static forRoot(settings: MailSettings): DynamicModule {
    return {
      module: MailModule,
      global: true,
      providers: [
        { provide: MAIL_SETTINGS, useValue: settings },
        { provide: MAIL_TIMEOUTS, useValue: defaultMailTimeouts },
        MailSender,
      ],
      exports: [MAIL_SETTINGS, MailSender],
    };
  }
}
