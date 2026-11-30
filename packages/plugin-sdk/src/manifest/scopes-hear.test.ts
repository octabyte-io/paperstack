import { describe, expect, it } from 'vitest';

import { scopesHear } from '../core/index.js';

describe('scopesHear', () => {
  it('lets a plugin hear an event only when its approved scopes see the thing it is about', () => {
    expect(scopesHear(['documents:read'], 'document.created')).toBe(true);
    expect(scopesHear(['team:read'], 'membership.created')).toBe(true);
    expect(scopesHear(['team:read'], 'document.created')).toBe(false);
    expect(scopesHear([], 'tag.created')).toBe(false);
  });

  it('counts a write scope and trash:delete as seeing what documents:read sees', () => {
    expect(scopesHear(['tags:write'], 'version.created')).toBe(true);
    expect(scopesHear(['trash:delete'], 'folder.moved')).toBe(true);
    expect(scopesHear(['documents:write'], 'invite.created')).toBe(false);
  });

  it('never lets a plugin hear an event about plugins, or one PaperStack does not send', () => {
    expect(scopesHear(['documents:read', 'team:read', 'audit:read'], 'plugin.enabled')).toBe(false);
    expect(scopesHear(['documents:read'], 'document.creatd')).toBe(false);
  });
});
