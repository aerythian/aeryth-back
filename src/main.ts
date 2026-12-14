import { NestFactory } from '@nestjs/core';
import { RequestMethod, ValidationPipe } from '@nestjs/common';
import { json, type NextFunction, type Request, type Response } from 'express';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { AllExceptionsFilter } from './common/exceptions/all-exceptions.filter';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.use(cookieParser());
  const parseInference = json({ limit: '12mb' });
  app.use(['/v1/chat/completions', '/api/gateway/chat/completions'],
    (request: Request, response: Response, next: NextFunction) => parseInference(request, response, next));

  app.enableCors({
    // CORS_ORIGIN peut lister plusieurs origines séparées par des virgules.
    origin: (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:3001')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Aeryth-Residency', 'X-Aeryth-Sensitivity'],
    exposedHeaders: ['X-Aeryth-Request-Id', 'X-Aeryth-Connector', 'X-Aeryth-Model'],
  });

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  app.setGlobalPrefix('api', { exclude: [
    { path: 'v1/models', method: RequestMethod.GET },
    { path: 'v1/chat/completions', method: RequestMethod.POST },
  ] });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Hackathon API')
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth('auth-token')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`Server running on port ${port}`);
}

void bootstrap();
