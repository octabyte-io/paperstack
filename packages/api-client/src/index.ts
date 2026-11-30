// The main entry: standard web APIs only, so it runs wherever `fetch` exists (Node 24+, Bun, Deno,
// same-site browsers).
export {
  PaperStackConnectionError,
  PaperStackError,
  type AnyErrorCode,
  type ErrorCode,
  type Problem,
  type ServerProblem,
} from './errors.js';
export type { Fetch } from './answer.js';
export type {
  Catalogue,
  EventFrom,
  EventName,
  Flat,
  PaperStackEvent,
  PaperStackEventVersion,
} from './events.js';
export type { EventVersions, Payload } from './events.gen.js';
export type { FileAnswer } from './file-answer.js';
export type { ArgsOf, ItemsOf, Page, Paginate, PagingMethod } from './paginate.js';
export { type Client, PaperStack, type PaperStackOptions } from './paper-stack.js';
export type { ResourceMethod, Resources, Table } from './resources.js';
export type { components, operations, webhooks } from './operations.gen.js';
export type { resources, routes } from './routes.gen.js';
export type {
  Answer,
  AnswerOfSuccess,
  BodyOf,
  BodyRequired,
  CallOptions,
  ContentOf,
  HasRequired,
  IsCallable,
  IsNever,
  Json,
  Multipart,
  OperationOf,
  ParameterOf,
  Part,
  PathOf,
  PublicRoute,
  QueryOf,
  RequestArgs,
  RequestBodyOf,
  RequestRest,
  Route,
  Sendable,
  SuccessOf,
  SuccessStatus,
} from './route-types.js';
