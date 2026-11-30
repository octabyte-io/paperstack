// What the in-memory PaperStack answers about the person calling: a plugin is refused before it
// gets here, as the call is only for people.
import { actions, roleHolds } from '../../roles.js';
import type { Answer } from './answer.js';
import { sightOf } from './sight.js';

const getMe: Answer = ({ world, caller }) => {
  if (caller.kind !== 'person') throw new Error('Only a person is asked who they are.');
  return {
    status: 200,
    body: {
      user: {
        id: caller.user.id,
        name: caller.user.name,
        email: caller.email,
        emailVerified: true,
      },
      membership: {
        id: caller.membershipId,
        organizationId: world.organizationId,
        role: caller.role,
      },
      can: actions.filter((action) => roleHolds(caller.role, action)),
      organization: {
        id: world.organizationId,
        name: world.organizationName,
        logoUrl: world.logo ? `/api/v1/organization/logo/${world.logo.id}` : null,
      },
      topLevel: sightOf(world, caller).levelIn(null),
    },
  };
};

export const personAnswers: Readonly<Record<string, Answer>> = { getMe };
