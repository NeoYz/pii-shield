import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

/**
 * OpenAI-compatible error envelope for `/v1/*`, while keeping the original
 * Nest shape for the rest of the API.
 *
 *   { "error": { "message", "type", "param", "code" } }
 *
 * Messages are produced by this application (never from upstream providers),
 * so no PII or provider detail leaks into the response.
 */
@Catch()
export class OpenAiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(OpenAiErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<FastifyRequest>();
    const reply = context.getResponse<FastifyReply>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;

    if (reply.raw.headersSent) {
      // Streaming: status is fixed. Terminate the connection without a fake
      // [DONE] so the client sees an incomplete stream instead of success.
      reply.raw.end();
      return;
    }

    const message = safeMessage(exception);
    if (!isOpenAiPath(request.url)) {
      reply.status(status).send({
        statusCode: status,
        message,
        error: statusName(status),
      });
      return;
    }

    if (!(exception instanceof HttpException)) {
      this.logger.error(`Gateway failure: ${(exception as Error)?.name}`);
    }
    reply
      .status(status)
      .header('Content-Type', 'application/json')
      .send({ error: openAiError(status, message) });
  }
}

export function openAiError(
  status: number,
  message: string,
): {
  message: string;
  type: string;
  param: string | null;
  code: string | null;
} {
  const base = { message, param: null, code: null };
  if (status === 400) {
    return { ...base, type: 'invalid_request_error' };
  }
  if (status === 401) {
    return {
      ...base,
      type: 'invalid_request_error',
      code: 'invalid_api_key',
    };
  }
  if (status === 403) {
    return { ...base, type: 'permission_error' };
  }
  if (status === 404) {
    return { ...base, type: 'invalid_request_error', code: 'model_not_found' };
  }
  if (status === 409) {
    return {
      ...base,
      type: 'invalid_request_error',
      code: 'content_quarantined',
    };
  }
  if (status === 422) {
    return {
      ...base,
      type: 'invalid_request_error',
      code: 'content_policy_violation',
    };
  }
  if (status === 429) {
    return { ...base, type: 'rate_limit_error', code: 'rate_limit_exceeded' };
  }
  if (status === 504) {
    return { ...base, type: 'api_error', code: 'timeout' };
  }
  if (status >= 500) {
    return { ...base, type: 'api_error', code: 'server_error' };
  }
  return { ...base, type: 'invalid_request_error' };
}

function isOpenAiPath(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split('?')[0];
  return path === '/v1' || path.startsWith('/v1/');
}

function safeMessage(exception: unknown): string {
  if (!(exception instanceof HttpException)) {
    return 'Internal server error.';
  }
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  if (response && typeof response === 'object') {
    const message = (response as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.map(String).join('; ');
  }
  return exception.message;
}

function statusName(status: number): string {
  if (status === 400) return 'Bad Request';
  if (status === 401) return 'Unauthorized';
  if (status === 403) return 'Forbidden';
  if (status === 404) return 'Not Found';
  if (status === 409) return 'Conflict';
  if (status === 422) return 'Unprocessable Entity';
  if (status === 429) return 'Too Many Requests';
  if (status >= 500) return 'Internal Server Error';
  return 'Error';
}
