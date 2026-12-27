import { existsSync } from 'node:fs';

import { expect, it } from 'vitest';

import { fixtureRecordWelsh, fixtureSnapshot } from '../testing/ledger.ts';
import { onwardPictures } from './onward.ts';
import { renderPage } from './page.ts';
import { pageLanguages } from './words.ts';

it.each(pageLanguages)(
  'ends the page with a picture card for each of three other products (%s)',
  (language) => {
    const page = renderPage(fixtureSnapshot(), language, fixtureRecordWelsh);
    const section = /<section class="onward"[\s\S]*?<\/section>/.exec(
      page,
    )?.[0];

    const pictures = [...(section ?? '').matchAll(/<img src="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(pictures).toHaveLength(3);
    expect(pictures).toEqual(onwardPictures);
  },
);

it('has every picture it shows', () => {
  for (const picture of onwardPictures) {
    expect(existsSync(new URL(`./${picture}`, import.meta.url))).toBe(true);
  }
});
