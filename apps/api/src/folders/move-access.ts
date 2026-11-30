import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ProblemException, problemContent } from '../api-pattern/problem.js';
import type { Transaction } from '../database/database.js';
import type { Sight } from '../sight/sight.js';
import { AccessTree, widens } from './access-tree.js';

const morePeopleWouldSee = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'more_people_would_see',
    'Only an Owner or Admin can move this, because more people would see it.',
  );

/** Documents an endpoint's `403 more_people_would_see` answer for a move that would widen access. */
export const MorePeopleWouldSeeResponse = () =>
  ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'The move would let more people see it, which only the Owner or an Admin may do (more_people_would_see)',
    content: problemContent,
  });

/** What is moving: a document sitting in a folder (`null` at the top), or a folder. */
export type Moving = { documentIn: string | null } | { folder: string };

/**
 * Refuses with `403 more_people_would_see` moving `moving` into folder `to` (the top when `null`)
 * when more people would then see it (see the ADR on folder access being decided in one place):
 * access only narrows, unless the Owner or an Admin, who see everything, chooses otherwise. A
 * document, and a folder with no list of its own, takes the access of where it lands; a limited
 * folder keeps its own list, trimmed to the people who see the new place. Run it under the
 * organization's folder lock.
 */
export async function refuseWidening(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  moving: Moving,
  to: string | null,
): Promise<void> {
  if (sight.seesEverything) return;
  const tree = await AccessTree.read(tx, organizationId);
  const [before, after] =
    'folder' in moving
      ? [tree.seersIn(moving.folder), tree.seersIfMoved(moving.folder, to)]
      : [tree.seersIn(moving.documentIn), tree.seersIn(to)];
  if (widens(before, after)) throw morePeopleWouldSee();
}
