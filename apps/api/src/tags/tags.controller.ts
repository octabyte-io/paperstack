import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Endpoint } from '../api-pattern/endpoint.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { CreateTagInput, Tag, TagListQuery, TagPage, UpdateTagInput } from './tags.schemas.js';
import { TagNameTakenResponse, TagNotFoundResponse } from './tag-responses.js';
import { TagsService } from './tags.service.js';

/** The tags the caller's organization shares. */
@Controller('v1/tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  @Endpoint({
    id: 'listTags',
    summary: 'List tags',
    area: 'Tags',
    description:
      "Lists the organization's tags, each with how many documents in use the caller can see carry it (every tag is listed for everyone), a page at a time: send the previous page's `nextCursor` as `cursor` for the next one, with the same `sort`. `sort` is `name` (ignoring case, the default), `most_used` (highest `documentCount` first) or `newest` (by creation); ties go by `id`. With `q`, only tags whose name contains it, ignoring case; with `name`, only the tag named exactly that, ignoring case (none when no tag has it).",
  })
  @Needs('documents.view')
  @Responds(TagPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: TagListQuery }) query: TagListQuery,
  ): Promise<TagPage> {
    return this.tags.list(signedIn, query);
  }

  @Post()
  @Endpoint({
    id: 'createTag',
    summary: 'Create a tag',
    area: 'Tags',
    description:
      'Creates a tag. Spaces in the name are trimmed and squeezed; without a color it gets a random one of the 12.',
  })
  @Needs('tags.create')
  @Records('tag.created')
  @Responds(Tag, HttpStatus.CREATED)
  @TagNameTakenResponse()
  create(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: CreateTagInput }) input: CreateTagInput,
  ): Promise<Tag> {
    return this.tags.create(signedIn, input);
  }

  @Patch(':id')
  @Endpoint({
    id: 'updateTag',
    summary: 'Rename or recolor a tag',
    area: 'Tags',
    description:
      "Renames and/or recolors a tag, on every document at once: send only the fields that change. Spaces in the name are trimmed and squeezed; changing only the case of the tag's own name is fine.",
  })
  @Needs('tags.manage')
  @Records('tag.edited')
  @Responds(Tag)
  @TagNameTakenResponse()
  @TagNotFoundResponse()
  update(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: UpdateTagInput }) input: UpdateTagInput,
  ): Promise<Tag> {
    return this.tags.update(signedIn, id, input);
  }

  @Delete(':id')
  @Endpoint({
    id: 'deleteTag',
    summary: 'Delete a tag',
    area: 'Tags',
    description:
      'Deletes a tag for good: it comes off every document, including those in the trash. The documents themselves are left as they are. There is no undo.',
  })
  @Needs('tags.manage')
  @Records('tag.deleted')
  @RespondsNoContent()
  @TagNotFoundResponse()
  delete(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose, as for update: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<void> {
    return this.tags.delete(signedIn, id);
  }
}
