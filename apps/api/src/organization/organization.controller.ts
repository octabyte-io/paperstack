import {
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Patch,
  Put,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { type StoredFileResponse, streamStoredFile } from '../api-pattern/stream-stored-file.js';
import { AnyRole, Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { FileUploadBody, noFileSent } from '../uploads/file-upload.js';
import { UploadErrorsInterceptor } from '../uploads/upload-errors.interceptor.js';
import { LogoResponses, LogoUploadResponses, logoHeaders } from './logo-headers.js';
import { logoLimit } from './logo-limit.js';
import { LogoService } from './logo.service.js';
import { ChangeOrganizationInput, OrganizationSettings } from './organization.schemas.js';
import { OrganizationService } from './organization.service.js';

interface UploadRequest {
  headers: { 'content-type'?: string };
}

/** The caller's organization's settings. */
@Controller('v1/organization')
export class OrganizationController {
  private readonly logger = new Logger('Logo');

  constructor(
    private readonly organization: OrganizationService,
    private readonly logo: LogoService,
  ) {}

  @Get()
  @Endpoint({
    id: 'getOrganizationSettings',
    summary: "Get the organization's settings",
    description: "The organization's id, name, slug and logo address, for its settings page.",
  })
  @InternalEndpoint('Organization settings are managed in the browser only.')
  @Needs('organization.editSettings')
  @Responds(OrganizationSettings)
  read(@SignedIn() signedIn: SignedInContext): Promise<OrganizationSettings> {
    return this.organization.read(signedIn.membership.organizationId);
  }

  @Patch()
  @Endpoint({
    id: 'changeOrganizationSettings',
    summary: "Change the organization's settings",
    description:
      "Changes the organization's name, slug or both; fields left out stay as they are. Renaming never changes the slug. A slug another organization has answers `validation_failed` on `slug`.",
  })
  @InternalEndpoint('Organization settings are managed in the browser only.')
  @Needs('organization.editSettings')
  @Records('organization.edited', 'organization.default_level_changed')
  @Responds(OrganizationSettings)
  change(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: ChangeOrganizationInput }) input: ChangeOrganizationInput,
  ): Promise<OrganizationSettings> {
    return this.organization.change(signedIn, input);
  }

  @Put('logo')
  @Endpoint({
    id: 'replaceOrganizationLogo',
    summary: "Replace the organization's logo",
    description:
      "Replaces the organization's logo with an uploaded image: a `multipart/form-data` body with one part named `file`, a PNG, JPEG, WebP, GIF or SVG of at most 5 MB and 40 million pixels. It is stored as a PNG fitting inside 512\u00d7512, under a new address.",
  })
  @InternalEndpoint('Organization settings are managed in the browser only.')
  @Needs('organization.editSettings')
  @Records('organization.logo_changed')
  @UseInterceptors(new UploadErrorsInterceptor(logoLimit), FileInterceptor('file'))
  @FileUploadBody()
  @Responds(OrganizationSettings)
  @LogoUploadResponses()
  replaceLogo(
    @SignedIn() signedIn: SignedInContext,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Req() request: UploadRequest,
  ): Promise<OrganizationSettings> {
    if (!file) throw noFileSent(request.headers['content-type']);
    return this.logo.replace(signedIn, file.buffer);
  }

  @Delete('logo')
  @Endpoint({
    id: 'removeOrganizationLogo',
    summary: "Remove the organization's logo",
    description:
      "Removes the organization's logo, so everyone sees its first-letter tile; fine without one.",
  })
  @InternalEndpoint('Organization settings are managed in the browser only.')
  @Needs('organization.editSettings')
  @Records('organization.logo_removed')
  @RespondsNoContent()
  removeLogo(@SignedIn() signedIn: SignedInContext): Promise<void> {
    return this.logo.remove(signedIn);
  }

  @Get('logo/:logoId')
  @Endpoint({
    id: 'getOrganizationLogo',
    summary: "Get the organization's logo",
    area: 'Organization',
    description:
      "The organization's current logo, a PNG, for any signed-in user of it. Each logo has its own address, so it may be cached for good.",
  })
  @AnyRole()
  @LogoResponses()
  async fetchLogo(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('logoId') logoId: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.logo.open(signedIn.membership.organizationId, logoId);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: logoHeaders(file.size),
      describedAs: `Sending logo ${logoId}`,
      logger: this.logger,
    });
  }
}
