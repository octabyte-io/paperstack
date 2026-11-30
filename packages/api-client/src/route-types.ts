// Type plumbing from a route (`'GET /api/v1/documents/{id}'`) to what a call takes and answers, read from
// the operation types generated from the public OpenAPI file. Nothing here names a single endpoint.
import type { Flat } from './events.js';
import type { FileAnswer } from './file-answer.js';
import type { operations } from './operations.gen.js';
import type { routes } from './routes.gen.js';

export type PublicRoute = keyof typeof routes;
export type OperationOf<R extends PublicRoute> = operations[(typeof routes)[R]];

export type SuccessStatus = 200 | 201 | 202 | 203 | 204 | 205 | 206;
export type SuccessOf<O> = O extends { responses: infer Answers }
  ? Answers[Extract<keyof Answers, SuccessStatus>]
  : never;
export type BodyOf<O> = O extends { requestBody?: infer Body } ? NonNullable<Body> : never;
export type ContentOf<Body> = Body extends { content: infer Content } ? Content : never;
export type ParameterOf<O, In extends 'path' | 'query'> = O extends {
  parameters: { [K in In]?: infer Values };
}
  ? NonNullable<Values>
  : never;

export type IsNever<T> = [T] extends [never] ? true : false;
export type Json<Content> = Content extends { 'application/json': infer Value } ? Value : never;
/** An upload's body: its fields, each file part a `File`. */
export type Multipart<Content> = Content extends { 'multipart/form-data': infer Value }
  ? Value
  : never;
/** A body the client can send: JSON, or an upload's fields. */
export type Sendable<Content> = Json<Content> | Multipart<Content>;

/**
 * What a success resolves to: its JSON body, a `FileAnswer` when it answers a file (a download, a
 * preview, a picture) rather than JSON, or `undefined` for one with no body.
 */
export type AnswerOfSuccess<Success> = Success extends { content: infer Content }
  ? IsNever<Json<Content>> extends true
    ? FileAnswer
    : Json<Content>
  : Success extends { content?: never }
    ? undefined
    : never;

/** Whether the client can call the operation: it sends nothing, JSON or an upload, and answers. */
export type IsCallable<O> =
  IsNever<AnswerOfSuccess<SuccessOf<O>>> extends true
    ? false
    : IsNever<BodyOf<O>> extends true
      ? true
      : IsNever<Sendable<ContentOf<BodyOf<O>>>> extends true
        ? false
        : true;

/** Every public route the client can call: `'<METHOD> <path>'`, as in the API docs. */
export type Route = {
  [R in PublicRoute]: IsCallable<OperationOf<R>> extends true ? R : never;
}[PublicRoute];

/** One part (`path`, `query`, `body`) of a call: required, optional, or not taken at all. */
export type Part<Name extends string, Value, Required extends boolean> =
  IsNever<Value> extends true
    ? { [K in Name]?: never }
    : Required extends true
      ? { [K in Name]: Value }
      : { [K in Name]?: Value };

/** Whether `Value` has a required field (when all are optional, it takes its own `Partial`). */
export type HasRequired<Value> =
  IsNever<Value> extends true ? false : Partial<Value> extends Value ? false : true;

export type PathOf<O> = ParameterOf<O, 'path'>;
export type QueryOf<O> = ParameterOf<O, 'query'>;
export type RequestBodyOf<O> = Sendable<ContentOf<BodyOf<O>>>;
export type BodyRequired<O> = O extends { requestBody: unknown } ? true : false;

/** What a call to `route` takes: `{ path, query, body }` exactly as the API document describes them. */
export type RequestArgs<R extends Route> = Flat<
  Part<'path', PathOf<OperationOf<R>>, HasRequired<PathOf<OperationOf<R>>>> &
    Part<'query', QueryOf<OperationOf<R>>, HasRequired<QueryOf<OperationOf<R>>>> &
    Part<'body', RequestBodyOf<OperationOf<R>>, BodyRequired<OperationOf<R>>>
>;

/** What a call to `route` resolves to: its answer body, or `undefined` when it answers with none. */
export type Answer<R extends Route> = AnswerOfSuccess<SuccessOf<OperationOf<R>>>;

/** Options of any single call. */
export interface CallOptions {
  /** Cancels the call. */
  signal?: AbortSignal;
}

/** The arguments after the route: `args` may be left out when the route needs nothing. */
export type RequestRest<R extends Route> =
  HasRequired<RequestArgs<R>> extends false
    ? [args?: RequestArgs<R>, options?: CallOptions]
    : [args: RequestArgs<R>, options?: CallOptions];
