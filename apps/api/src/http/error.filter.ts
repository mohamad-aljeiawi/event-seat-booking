import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { AppError, HEADERS, type ErrorBody } from '@app/contracts';
import { errorMessage } from '@app/i18n';
import type { Response } from 'express';

/** Every error leaves the API as `{ "error": { "code", "message", ... } }`, with its status. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ErrorFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const error = toAppError(exception);
    if (error.code === 'INTERNAL_ERROR') this.logger.error(exception);
    const { unavailable, isolated, retryAfterSeconds } = error.details;
    const message = errorMessage('en', error.code, error.details);
    const body: ErrorBody = {
      error: {
        code: error.code,
        message:
          error.reason === undefined ? message : `${message.replace(/\.$/, '')}: ${error.reason}.`,
        ...(unavailable === undefined ? {} : { unavailable }),
        ...(isolated === undefined ? {} : { isolated }),
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      },
    };
    const response = host.switchToHttp().getResponse<Response>();
    if (retryAfterSeconds !== undefined)
      response.setHeader(HEADERS.retryAfter, String(retryAfterSeconds));
    response.status(error.status).json(body);
  }
}

function toAppError(exception: unknown): AppError {
  if (exception instanceof AppError) return exception;
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status === HttpStatus.NOT_FOUND) return new AppError('NOT_FOUND');
    if (status < 500) return new AppError('INVALID_REQUEST', {}, exception.message);
  }
  return new AppError('INTERNAL_ERROR');
}
