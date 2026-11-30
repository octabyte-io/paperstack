import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/** The users of an organization, as every role may see them. */
@Module({
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
