import {
  createParamDecorator,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AppError, decodeUserId, HEADERS } from '@app/contracts';
import type { Request } from 'express';

type RequestWithUser = Request & { userId?: string };

/**
 * Every request names its user in X-User-Id: percent-encoded UTF-8, 1 to 50 characters once
 * decoded. The decoded value is the user id everywhere after this guard.
 */
@Injectable()
export class UserIdGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const value = request.headers[HEADERS.userId];
    if (typeof value !== 'string' || value.length === 0)
      throw new AppError('INVALID_REQUEST', {}, 'the X-User-Id header is missing');
    const decoded = decodeUserId(value);
    if (!decoded.ok) throw new AppError('INVALID_REQUEST', {}, decoded.reason);
    request.userId = decoded.userId;
    return true;
  }
}

/** The user the guard read from X-User-Id. */
export const UserId = createParamDecorator((_: unknown, context: ExecutionContext): string => {
  const userId = context.switchToHttp().getRequest<RequestWithUser>().userId;
  if (userId === undefined) throw new Error('UserIdGuard did not run');
  return userId;
});
