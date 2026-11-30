import { Module } from '@nestjs/common';
import { PasswordsModule } from '../passwords/passwords.module.js';
import { AccessTokensController } from './access-tokens.controller.js';
import { AccessTokensService } from './access-tokens.service.js';
import { EndedTokenSweep } from './ended-token-sweep.js';
import { ExpiryReminder } from './expiry-reminder.js';
import { OrganizationAccessTokensController } from './organization-access-tokens.controller.js';
import { OrganizationAccessTokensService } from './organization-access-tokens.service.js';
import { TokenRevokedNotice } from './token-revoked-notice.js';
import { AccessTokenFinder } from './token-finder.js';

/** Access tokens: secrets a person makes so their scripts can call the api as them. */
@Module({
  imports: [PasswordsModule],
  controllers: [AccessTokensController, OrganizationAccessTokensController],
  providers: [
    AccessTokensService,
    OrganizationAccessTokensService,
    TokenRevokedNotice,
    AccessTokenFinder,
    EndedTokenSweep,
    ExpiryReminder,
  ],
  exports: [AccessTokenFinder],
})
export class AccessTokensModule {}
