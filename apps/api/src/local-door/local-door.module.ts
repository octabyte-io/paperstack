import { type DynamicModule, Module } from '@nestjs/common';
import { RestoringModule } from '../restoring/restoring.module.js';
import { LOCAL_DOOR_SOCKET, LocalDoor } from './local-door.js';

/** The api's local-only door (ADR 0087) on the socket file `socket`; `startApi` opens it. */
@Module({})
export class LocalDoorModule {
  static forRoot(socket: string): DynamicModule {
    return {
      module: LocalDoorModule,
      imports: [RestoringModule],
      providers: [{ provide: LOCAL_DOOR_SOCKET, useValue: socket }, LocalDoor],
      exports: [LocalDoor],
    };
  }
}
