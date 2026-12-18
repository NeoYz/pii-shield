import { FastifyReply, FastifyRequest } from 'fastify';
import {
  parseCookies,
  REFRESH_COOKIE,
  serializeCookie,
} from '../helper/cookies';

export function setRefreshCookie(
  reply: FastifyReply,
  token: string,
  maxAgeSeconds: number,
): void {
  reply.header(
    'Set-Cookie',
    serializeCookie(REFRESH_COOKIE, token, {
      maxAge: maxAgeSeconds,
      path: '/auth',
      httpOnly: true,
      sameSite: 'Lax',
      secure: (process.env.COOKIE_SECURE ?? 'false') === 'true',
    }),
  );
}

export function clearRefreshCookie(reply: FastifyReply): void {
  reply.header(
    'Set-Cookie',
    serializeCookie(REFRESH_COOKIE, '', { maxAge: 0, path: '/auth' }),
  );
}

export function refreshTokenFrom(
  request: FastifyRequest,
  bodyToken?: string,
): string {
  return (
    parseCookies(request.headers.cookie)[REFRESH_COOKIE] ?? bodyToken ?? ''
  );
}
