import { expect, it } from 'vitest';

import * as client from './index.js';

it('exports no runtime value for events: PaperStackEvent is a type only', () => {
  expect(Object.keys(client).sort()).toEqual([
    'PaperStack',
    'PaperStackConnectionError',
    'PaperStackError',
  ]);
});
