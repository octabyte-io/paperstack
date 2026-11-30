import { type DynamicModule, Global, Module } from '@nestjs/common';

/** Injection token of the install's `PUBLIC_URL`: `@Inject(PUBLIC_URL) publicUrl: PublicUrl`. */
export const PUBLIC_URL = Symbol('PublicUrl');

/** The address people open PaperStack on (`PUBLIC_URL`), if it is set. */
export interface PublicUrl {
  address?: string | undefined;
}

/** Makes the install's `PUBLIC_URL` available to every module. */
@Global()
@Module({})
export class PublicUrlModule {
  static forRoot(address: string | undefined): DynamicModule {
    return {
      module: PublicUrlModule,
      providers: [{ provide: PUBLIC_URL, useValue: { address } satisfies PublicUrl }],
      exports: [PUBLIC_URL],
    };
  }
}
