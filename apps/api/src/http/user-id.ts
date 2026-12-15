import {
  createParamDecorator,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AppError, HEADERS, USER_ID_MAX_LENGTH, userIdSchema } from '@app/contracts';
import type { Request } from 'express';

type RequestWithUser = Request & { userId?: string };

/** Every request names its user in X-User-Id: any non-empty string up to 50 characters. */
@Injectable()
export class UserIdGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const value = request.headers[HEADERS.userId];
    if (typeof value !== 'string' || value.length === 0)
      throw new AppError('INVALID_REQUEST', {}, 'the X-User-Id header is missing');
    if (!userIdSchema.safeParse(value).success)
      throw new AppError(
        'INVALID_REQUEST',
        {},
        `X-User-Id must be 1 to ${USER_ID_MAX_LENGTH} characters`,
      );
    request.userId = value;
    return true;
  }
}

/** The user the guard read from X-User-Id. */
export const UserId = createParamDecorator((_: unknown, context: ExecutionContext): string => {
  const userId = context.switchToHttp().getRequest<RequestWithUser>().userId;
  if (userId === undefined) throw new Error('UserIdGuard did not run');
  return userId;
});
