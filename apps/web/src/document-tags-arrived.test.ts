import { describe, expect, it } from 'vitest';
import { arrivedTags, shownTags, type TagChange } from './document-tags';

const acme = { id: 't1', name: 'Acme Corp', color: 'blue' } as const;
const invoice = { id: 't2', name: 'invoice', color: 'green' } as const;
const tax = { id: 't3', name: 'Tax', color: 'red' } as const;

describe('the tags that arrive on the document from elsewhere', () => {
  it('names a tag shown now that wasn’t before, such as one a plugin section added', () => {
    expect(arrivedTags(['t1', 't3'], [acme, invoice, tax], [])).toEqual(['t2']);
  });

  it('names none when the document is first shown', () => {
    expect(arrivedTags(undefined, [acme, tax], [])).toEqual([]);
  });

  it('names none for a tag added here, while it is saved or once it is', () => {
    const adding: TagChange[] = [{ kind: 'add', tag: invoice }];
    const whileSaving = shownTags([acme, tax], adding);

    expect(arrivedTags(['t1', 't3'], whileSaving, adding)).toEqual([]);
    expect(
      arrivedTags(
        whileSaving.map(({ id }) => id),
        [acme, invoice, tax],
        [],
      ),
    ).toEqual([]);
  });
});
