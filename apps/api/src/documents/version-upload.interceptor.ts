import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { from, type Observable, switchMap } from 'rxjs';
import { signedInOf } from '../sessions/signed-in.js';
import { DocumentsService } from './documents.service.js';
import { uploadAsVersionOf } from './upload-storage.js';

interface VersionRequest {
  params: { id: string };
}

/**
 * Checks the document a version is added to before a byte of the body is read, and has the file
 * stored as its new version: a malformed, unknown, other organization's or trashed document
 * answers `404 document_not_found`, and a level without Edit in its folder `403 level_too_low`, with
 * nothing stored. Must run before the file interceptor.
 */
@Injectable()
export class VersionUploadInterceptor implements NestInterceptor {
  constructor(private readonly documents: DocumentsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<VersionRequest>();
    return from(this.check(request)).pipe(switchMap(() => next.handle()));
  }

  private async check(request: VersionRequest): Promise<void> {
    const id = await this.documents.findFor(signedInOf(request), request.params.id, 'edit');
    uploadAsVersionOf(request, id);
  }
}
