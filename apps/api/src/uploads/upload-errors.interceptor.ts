import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { catchError, type Observable } from 'rxjs';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { isOutOfSpace, storageFull } from '../storage/storage-full.js';
import { type SizeLimit, UploadLimit } from './upload-limit.js';

// Nobody reads this answer (the connection is gone); being a problem, it keeps the log free of an
// error that is no fault of the api's.
const cutOff = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'upload_cut_off',
    'The upload stopped before the whole file arrived. Nothing was saved.',
  );

/**
 * Refuses an upload whose `Content-Length` is over the size limit before reading any of it, then
 * turns what can go wrong while receiving an upload into problems: a file over the limit becomes
 * the limit's `413`, a form multer refuses (a second file, an extra field, a broken body)
 * `400 validation_failed` on `file`, a full disk `507 storage_full`, and a client that hangs up
 * mid-upload is not logged as an api error. Anything else is left to the global filter.
 *
 * Used by class, it applies the document {@link UploadLimit}; `new` it with another
 * {@link SizeLimit} for other uploads.
 */
@Injectable()
export class UploadErrorsInterceptor implements NestInterceptor {
  constructor(@Inject(UploadLimit) private readonly limit: SizeLimit) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      readableAborted: boolean;
      headers: { 'content-length'?: string };
    }>();
    // Answered at once with the connection kept open; Node discards whatever body still comes.
    if (this.limit.refusesLength(request.headers['content-length'])) {
      throw this.limit.fileTooLarge();
    }
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof ProblemException) throw error;
        if (request.readableAborted) throw cutOff();
        if (error instanceof PayloadTooLargeException) throw this.limit.fileTooLarge();
        if (error instanceof BadRequestException) {
          throw validationFailed([
            { field: 'file', message: 'Must be one file in a part named file, with nothing else.' },
          ]);
        }
        if (isOutOfSpace(error)) throw storageFull();
        throw error;
      }),
    );
  }
}
