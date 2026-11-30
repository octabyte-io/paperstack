import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  type INestApplication,
  Module,
  Param,
  Post,
} from '@nestjs/common';
import { get } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ClockModule } from '../clock/clock.js';
import { ErrorReportsModule } from '../error-reports/error-reports.module.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { ApiPatternModule } from './api-pattern.module.js';
import { errorCodes } from './error-codes.js';
import { Responds } from './responds.js';

const NoteInput = z.strictObject({
  title: z.string().min(1).max(10),
  owner: z.strictObject({ email: z.email() }),
});

/** A stand-in feature using the api pattern, so these tests don't depend on any real endpoint. */
@Controller('probe')
class ProbeController {
  @Post('notes')
  create(@Body({ schema: NoteInput }) note: z.infer<typeof NoteInput>): { title: string } {
    return { title: note.title };
  }

  @Get('me')
  @Responds(z.object({ id: z.string(), name: z.string() }))
  me(): { id: string; name: string; passwordHash: string } {
    return { id: 'u1', name: 'Ann', passwordHash: '$argon2id$secret' };
  }

  /** Throws Nest's own error for any 4xx status, as Nest or a library may. */
  @Get('nest-error/:status')
  nestError(@Param('status') status: string): never {
    throw new HttpException('from Nest', Number(status));
  }

  @Get('crash')
  crash(): never {
    throw new Error('Failed query: select 1', {
      cause: new Error('connect ECONNREFUSED db.internal:5432'),
    });
  }
}

// Error reports off, as with no `SENTRY_DSN`: the filter reports through them.
@Module({
  imports: [ApiPatternModule, ClockModule, ErrorReportsModule.forRoot('api', undefined)],
  controllers: [ProbeController],
})
class ProbeModule {}

describe('the api pattern over HTTP', () => {
  let api: INestApplication;
  let url: string;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    api = await NestFactory.create(ProbeModule, { logger });
    await api.listen(0);
    url = await api.getUrl();
  });

  afterAll(async () => {
    await api.close();
  });

  async function post(path: string, body: unknown): Promise<Response> {
    return fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('rejects bad input with 400 validation_failed, listing every bad field by dotted name', async () => {
    const response = await post('/probe/notes', {
      title: '',
      owner: { email: 'not-an-email', nickname: 'x' },
      colour: 'red',
    });

    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    const problem = (await response.json()) as Record<string, unknown>;
    expect(problem).toMatchObject({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      code: 'validation_failed',
      detail: expect.any(String) as unknown,
    });
    expect(problem.errors).toEqual(
      expect.arrayContaining([
        { field: 'title', message: 'Required.' },
        { field: 'owner.email', message: 'Must be a valid email address.' },
        { field: 'owner.nickname', message: 'Unknown field.' },
        { field: 'colour', message: 'Unknown field.' },
      ]),
    );
    expect(problem.errors).toHaveLength(4);
  });

  it('accepts good input', async () => {
    const response = await post('/probe/notes', { title: 'Hi', owner: { email: 'a@b.co' } });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ title: 'Hi' });
  });

  it('answers an unexpected error with a generic 500 internal_error, the detail and its cause only in the log', async () => {
    const response = await fetch(`${url}/probe/crash`);

    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'Something went wrong on our side. Please try again.',
      code: 'internal_error',
    });
    expect(body).not.toContain('ECONNREFUSED');
    const logged = logger.at('error').join('\n');
    expect(logged).toContain('Failed query: select 1');
    expect(logged).toContain('connect ECONNREFUSED db.internal:5432');
  });

  it('filters a response by its declared schema, so undeclared fields never leak', async () => {
    const response = await fetch(`${url}/probe/me`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'u1', name: 'Ann' });
  });

  it("answers Nest's own errors, like an unknown address, as problem details too", async () => {
    const response = await fetch(`${url}/probe/nowhere`);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Nothing exists at this address.',
      code: 'not_found',
    });
  });

  /** A GET through Node's own client: `fetch` refuses some answers, such as a 407. */
  function rawGet(path: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      get(`${url}${path}`, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (body += chunk));
        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, body });
        });
      }).on('error', reject);
    });
  }

  it('sends only codes from the error code list, each at its listed status', async () => {
    const nestStatuses = Object.values(HttpStatus)
      .filter((status) => typeof status === 'number')
      .map(Number)
      .filter((status) => status >= 400 && status < 500);
    const invalid = await post('/probe/notes', {});
    const answers = [
      { status: invalid.status, body: await invalid.text() },
      await rawGet('/probe/crash'),
      await rawGet('/probe/nowhere'),
    ];
    for (const status of nestStatuses) {
      answers.push(await rawGet(`/probe/nest-error/${String(status)}`));
    }

    expect(answers.length).toBeGreaterThan(20);
    for (const answer of answers) {
      const { code, status } = JSON.parse(answer.body) as { code: string; status: number };
      expect(Object.keys(errorCodes), code).toContain(code);
      expect(status, code).toBe(errorCodes[code as keyof typeof errorCodes].status);
      expect(answer.status, code).toBe(status);
    }
  });
});
