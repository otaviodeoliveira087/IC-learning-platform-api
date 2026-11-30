import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { static as serveStatic } from 'express';
import { localStorageConfig } from './config/file-storage.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const localStorage = localStorageConfig();
  if (localStorage) {
    app.use('/local-files', serveStatic(localStorage.directory, {
      dotfiles: 'deny', index: false,
      setHeaders(res) { res.setHeader('X-Content-Type-Options', 'nosniff'); },
    }));
  }
  app.enableCors();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = Number(process.env.PORT) || 3000;

  await app.listen(port, localStorage ? '127.0.0.1' : '0.0.0.0');

  console.log(`API running on port ${port}`);
}

bootstrap();