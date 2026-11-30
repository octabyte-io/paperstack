import { type DynamicModule, Module } from '@nestjs/common';
import { AccessTokensModule } from './access-tokens/access-tokens.module.js';
import { ApiDocsModule } from './api-docs/api-docs.module.js';
import { ApiPatternModule } from './api-pattern/api-pattern.module.js';
import { AuditModule } from './audit/audit.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { EmailModule } from './email/email.module.js';
import { EmailVerificationModule } from './email-verification/email-verification.module.js';
import { EventsModule } from './events/events.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { FileDeletesModule } from './file-deletes/file-deletes.module.js';
import { FieldsModule } from './fields/fields.module.js';
import { FloodLimitModule } from './flood-limit/flood-limit.module.js';
import { FoldersModule } from './folders/folders.module.js';
import { HealthModule } from './health/health.module.js';
import { InvitesModule } from './invites/invites.module.js';
import { MembershipsModule } from './memberships/memberships.module.js';
import { ErrorReportsModule } from './error-reports/error-reports.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { ClockModule } from './clock/clock.js';
import { CountsModule } from './counts/counts.module.js';
import { CsrfModule } from './csrf/csrf.module.js';
import { LocalDoorModule } from './local-door/local-door.module.js';
import { MailModule } from './mail/mail.module.js';
import { OpenApiModule } from './openapi/openapi.module.js';
import { OrganizationModule } from './organization/organization.module.js';
import { PasswordChangeModule } from './password-change/password-change.module.js';
import { PasswordResetsModule } from './password-resets/password-resets.module.js';
import { type PluginStartUp, PluginsModule } from './plugins/plugins.module.js';
import { ReadyModule } from './ready/ready.module.js';
import { SearchModule } from './search/search.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { PublicUrlModule } from './settings/public-url.js';
import { RestoringModule } from './restoring/restoring.module.js';
import { SetupModule } from './setup/setup.module.js';
import type { Settings } from './settings/settings.js';
import { StorageModule } from './storage/storage.module.js';
import { SystemModule } from './system/system.module.js';
import { TagsModule } from './tags/tags.module.js';
import { UsersModule } from './users/users.module.js';
import { ThirdPartyNoticesModule } from './third-party-notices/third-party-notices.module.js';
import { TrashModule } from './trash/trash.module.js';
import { UploadsModule } from './uploads/uploads.module.js';

@Module({})
export class AppModule {
  /**
   * The api's root module. `plugins` holds what was read of the plugins folder and the plugins
   * held off by their data as the api started; without it the folder is read afresh and no
   * plugin is held off by its data (say, to describe the api).
   */
  static register(settings: Settings, plugins: PluginStartUp = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AccessTokensModule,
        ApiDocsModule,
        ApiPatternModule,
        AuditModule.forRoot(settings.auditLogKeepDays),
        ClockModule,
        CountsModule.forRoot(settings.REDIS_URL),
        CsrfModule,
        DatabaseModule.forRoot(settings.DATABASE_URL),
        DocumentsModule,
        EmailModule,
        EmailVerificationModule,
        ErrorReportsModule.forRoot('api', settings.errorReports),
        EventsModule,
        ExportsModule.forRoot(settings.REDIS_URL),
        FieldsModule,
        FileDeletesModule,
        FloodLimitModule.forRoot(settings.floodLimits),
        FoldersModule,
        HealthModule,
        InvitesModule,
        MembershipsModule,
        MetricsModule.forRoot('api', settings.metrics),
        LocalDoorModule.forRoot(settings.localDoorSocket),
        MailModule.forRoot({ email: settings.email, publicUrl: settings.publicUrl }),
        OpenApiModule,
        OrganizationModule,
        PasswordChangeModule,
        PasswordResetsModule,
        PluginsModule.forRoot({
          pluginPlaces: { mounted: settings.PLUGINS_PATH, builtIn: settings.BUILT_IN_PLUGINS_PATH },
          redisUrl: settings.REDIS_URL,
          databaseUrl: settings.DATABASE_URL,
          secretsKeys: settings.secretsKeys,
          ...plugins,
        }),
        PublicUrlModule.forRoot(settings.publicUrl),
        ReadyModule,
        RestoringModule,
        SearchModule,
        SessionsModule,
        SetupModule,
        StorageModule.forRoot(settings.storage),
        SystemModule.forRoot(settings.REDIS_URL),
        TagsModule,
        ThirdPartyNoticesModule,
        TrashModule,
        UploadsModule.forRoot(settings.UPLOAD_MAX_SIZE_MB, settings.UPLOAD_ALLOWED_TYPES),
        UsersModule,
      ],
    };
  }
}
