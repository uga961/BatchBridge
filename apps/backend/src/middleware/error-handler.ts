import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_CODES, type ErrorCode } from '@batchbridge/shared';
import { ZodError } from 'zod';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function okResponse<T>(
  request: FastifyRequest,
  data: T,
  meta?: Record<string, unknown>,
) {
  return {
    success: true as const,
    data,
    ...(meta ? { meta } : {}),
    requestId: request.id,
  };
}

export function fastifyErrorHandler(
  error: FastifyError | AppError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send({
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
      requestId: request.id,
    });
  }

  if (error instanceof ZodError) {
    return reply.status(400).send({
      success: false,
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Request validation failed',
        details: error.flatten(),
      },
      requestId: request.id,
    });
  }

  const maybeFastify = error as FastifyError;
  if (maybeFastify.validation) {
    return reply.status(400).send({
      success: false,
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: maybeFastify.message || 'Validation error',
        details: maybeFastify.validation,
      },
      requestId: request.id,
    });
  }

  if (maybeFastify.statusCode && maybeFastify.statusCode >= 400 && maybeFastify.statusCode < 500) {
    const code =
      maybeFastify.statusCode === 429
        ? ERROR_CODES.RATE_LIMITED
        : ERROR_CODES.VALIDATION_ERROR;
    return reply.status(maybeFastify.statusCode).send({
      success: false,
      error: {
        code,
        message: maybeFastify.message,
      },
      requestId: request.id,
    });
  }

  request.log.error({ err: error }, 'Unhandled server error');
  return reply.status(500).send({
    success: false,
    error: {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'An unexpected error occurred',
    },
    requestId: request.id,
  });
}
