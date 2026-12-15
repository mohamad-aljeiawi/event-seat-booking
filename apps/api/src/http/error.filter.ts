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
    const response = host.switchToHttp().getResponse<Response>();
    const { retryAfterSeconds } = error.details;
    if (retryAfterSeconds !== undefined)
      response.setHeader(HEADERS.retryAfter, String(retryAfterSeconds));
    response.status(error.status).json(renderError(error));
  }
}

/** The body of a refusal. A stored idempotent reply is rendered here too, so it replays exactly. */
export function renderError(error: AppError): ErrorBody {
  const { unavailable, isolated, alternatives, retryAfterSeconds } = error.details;
  const message = errorMessage('en', error.code, error.details);
  return {
    error: {
      code: error.code,
      message:
        error.reason === undefined ? message : `${message.replace(/\.$/, '')}: ${error.reason}.`,
      ...(unavailable === undefined ? {} : { unavailable }),
      ...(isolated === undefined ? {} : { isolated }),
      ...(alternatives === undefined ? {} : { alternatives }),
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    },
  };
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
