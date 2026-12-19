import './app/telemetry/otel';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { AppModule } from './app.module';
import { DEFAULT_ENCRYPT_BACKEND, initPqc } from '@pii-shield/core';
import { initPrivacyRedact } from './app/pii/recognizers/privacy-redact';
import { OpenAiErrorFilter } from './app/gateway/openai-error.filter';
import {
  assertSecurityConfig,
  corsOriginList,
  environmentName,
  parseTrustProxy,
} from './app/config/security-config';

function loadDotEnv(): void {
  try {
    process.loadEnvFile?.('.env');
  } catch {
    // No .env file: the process environment is authoritative.
  }
}

function bodyLimit(): number {
  const value = Number(process.env.BODY_LIMIT ?? 1_048_576);
  return Number.isFinite(value) && value > 0
    ? Math.min(value, 52_428_800)
    : 1_048_576;
}

async function bootstrap(): Promise<void> {
  loadDotEnv();
  const environment = environmentName();
  assertSecurityConfig({ get: (key: string) => process.env[key] }, environment);
  if (environment !== 'production') {
    Logger.warn(
      `Running in ${environment} mode: development defaults are allowed. ` +
        'Set PII_SHIELD_ENV=production for fail-closed configuration.',
      'Bootstrap',
    );
  }

  if (DEFAULT_ENCRYPT_BACKEND === 'pqc') {
    await initPqc();
  }
  try {
    await initPrivacyRedact();
  } catch (cause) {
    Logger.warn(`privacy-redact not available: ${String(cause)}`, 'Bootstrap');
  }
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      trustProxy: parseTrustProxy(
        process.env.TRUST_PROXY,
        environment,
      ) as unknown as string | boolean | string[],
      bodyLimit: bodyLimit(),
    }),
  );
  app.enableShutdownHooks();

  app.enableCors({
    origin: corsOriginList(process.env.CORS_ORIGIN),
    credentials: true,
    // @fastify/cors defaults to GET/HEAD/POST only; the console uses
    // PUT/PATCH/DELETE for application management.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-API-Key',
      'X-Project-Id',
      'X-App-Id',
      'X-Conversation-Id',
      'X-Conversation-Shared',
      'X-Bootstrap-Token',
    ],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new OpenAiErrorFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('PII Shield API')
    .setDescription(
      'PII detection, anonymization, administration, billing and fine-tuning API.',
    )
    .setVersion('0.1.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  const fastifyInstance = app.getHttpAdapter().getInstance();
  const registerPlugin = fastifyInstance.register.bind(
    fastifyInstance,
  ) as unknown as (plugin: unknown, options: unknown) => Promise<unknown>;
  await registerPlugin(fastifySwagger, {
    mode: 'static',
    specification: { document },
  });
  await registerPlugin(fastifySwaggerUi, { routePrefix: '/docs' });

  fastifyInstance.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    return payload;
  });

  const port = Number(process.env.PORT ?? 8000);
  await app.listen(port, '0.0.0.0');
  Logger.log(
    `PII Shield API listening on http://localhost:${port} (${environment})`,
    'Bootstrap',
  );
}

void bootstrap();
