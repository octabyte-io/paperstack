import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { from, type Observable, switchMap } from 'rxjs';
import { createValidationPipe } from '../api-pattern/validation.js';
import { signedInOf } from '../sessions/signed-in.js';
import { UploadQuery } from './documents.schemas.js';
import { FoldersService } from '../folders/folders.service.js';

/**
 * Checks an upload's `?folder=` before a byte of the body is read: a form field would only arrive
 * after the streamed file (see the ADR on uploads streaming to storage). A bad query answers
 * `400 validation_failed` and a malformed, unknown or other organization's folder
 * `404 folder_not_found`, then a level without Upload there (the Default level at the top)
 * `403 level_too_low`, with nothing stored. Must run before the file interceptor.
 */
@Injectable()
export class UploadFolderInterceptor implements NestInterceptor {
  private readonly pipe = createValidationPipe();

  constructor(private readonly folders: FoldersService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ query: unknown }>();
    return from(this.check(request)).pipe(switchMap(() => next.handle()));
  }

  private async check(request: { query: unknown }): Promise<void> {
    const { folder } = (await this.pipe.transform(request.query, {
      type: 'query',
      schema: UploadQuery,
    })) as UploadQuery;
    await this.folders.uploadPlaceOf(signedInOf(request), folder);
  }
}
