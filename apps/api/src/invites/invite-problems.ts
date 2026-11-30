import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';

// Problems both sides of invites answer with: the owner inviting, and the invited person joining.

/** The email is already a user's: on invite, or on accept when they appeared meanwhile. */
export const alreadyOnTeam = () =>
  new ProblemException(HttpStatus.CONFLICT, 'already_on_team', 'Already on the team.');

/** The email is a deactivated person's in this organization: they are reactivated, not invited. */
export const alreadyOnTeamDeactivated = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'already_on_team_deactivated',
    'Already on the team but deactivated. Reactivate them instead.',
  );
