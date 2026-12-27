import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { STATUSES } from '@seen-to-fail/filter';
import type { PlantKind } from '@seen-to-fail/replay';
import { expect, it } from 'vitest';

import {
  fixtureCommit,
  fixtureContents,
  fixtureContentsFromAReplay,
  fixtureContentsWithAnUnsettledRun,
  fixtureRecordWelsh,
  fixtureReplayCommit,
  fixtureReplayRunUrl,
  fixtureReplayTool,
  fixtureReplayToolVersion,
  fixtureSnapshot,
  fixtureSummaries,
  fixtureSummariesWithAnUnsettledRun,
  fixtureUnsettledReason,
} from '../testing/ledger.ts';
import {
  escapeHtml,
  iconFilenames,
  publicLedgerAnchor,
  publishedStatusOrder,
  readableDay,
  renderNotFoundPage,
  renderPage,
} from './page.ts';
import { ledgerCheckUuid } from './identity.ts';
import { repositoryRoot } from './location.ts';
import { onwardAddresses } from './onward.ts';
import { buildSnapshot } from './snapshot.ts';
import type { PublishedCheck, PublishedLedger } from './snapshot.ts';

/**
 * The published page.
 *
 * Two things are worth testing about a rendered document, and neither is what
 * it looks like. One is that everything the record holds reaches it, because a
 * record that is not on the page is a record nobody will ever read. The other
 * is that it stays a document: no script, nothing fetched, nothing worked out
 * after the build.
 */

/**
 * Where the page is served, written out here rather than imported, so a change
 * to the address in the renderer has to be made a second time on purpose. It
 * is the domain GitHub Pages serves this repository at (#137), which nothing in
 * the build can read.
 */
const livePage = 'https://seen-to-fail.async-digital.com/';
const livePreview = 'https://seen-to-fail.async-digital.com/preview.png';

/** The one value the page gives a tag in its head, or every value if more. */
function headValues(page: string, attribute: string, key: string): string[] {
  const head = page.slice(0, page.indexOf('</head>'));
  return [
    ...head.matchAll(
      new RegExp(`<meta ${attribute}="${key}" content="([^"]*)">`, 'g'),
    ),
  ].map((match) => match[1] ?? '');
}

/**
 * The page is meant to be found and shared (#237). It used to carry
 * `noindex`, from when it was not yet ready to be linked; this holds that it
 * no longer asks search engines to leave it out.
 */
it('lets search engines index it', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  expect(page).not.toMatch(/noindex/i);
  expect(headValues(page, 'name', 'robots')).toEqual([]);
});

/**
 * A link to the page previews as a card rather than a bare address (#237).
 * Each tag appears once, and the addresses are absolute and point at the live
 * page and the image the build writes beside it, because a crawler has no page
 * to resolve a relative one against.
 */
it('carries the link-preview tags, once each, with absolute addresses', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  const description =
    "A record of whether each of this project's own checks has been seen to catch a defect planted on purpose.";
  const escaped = description.replace("'", '&#39;');

  expect(headValues(page, 'name', 'description')).toEqual([escaped]);
  expect(headValues(page, 'property', 'og:type')).toEqual(['website']);
  expect(headValues(page, 'property', 'og:title')).toEqual(['Seen to Fail']);
  expect(headValues(page, 'property', 'og:description')).toEqual([escaped]);
  expect(headValues(page, 'property', 'og:url')).toEqual([livePage]);
  expect(headValues(page, 'property', 'og:image')).toEqual([livePreview]);
  expect(headValues(page, 'property', 'og:image:width')).toEqual(['1200']);
  expect(headValues(page, 'property', 'og:image:height')).toEqual(['630']);
  expect(headValues(page, 'property', 'og:image:alt')).toHaveLength(1);
  expect(headValues(page, 'name', 'twitter:card')).toEqual([
    'summary_large_image',
  ]);
  expect(headValues(page, 'name', 'twitter:title')).toEqual(['Seen to Fail']);
  expect(headValues(page, 'name', 'twitter:description')).toEqual([escaped]);
  expect(headValues(page, 'name', 'twitter:image')).toEqual([livePreview]);
  expect(headValues(page, 'name', 'twitter:image:alt')).toHaveLength(1);
});

/**
 * A reader arriving cold is told what the page is before the result, and
 * where the code behind it lives (#237).
 */
it('says what it is above the headline, and links the repository', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  const line =
    '<p class="eyebrow about">Seen to Fail is a record of whether each of this project&#39;s own checks has been seen to catch a defect planted on purpose, kept in <a href="https://github.com/async-digital-ltd/seen-to-fail">its repository on GitHub</a>.</p>';
  expect(page).toContain(line);
  expect(page.indexOf(line)).toBeLessThan(page.indexOf('<h1>'));
});

/**
 * The headline's count is a count of the checks on this ledger, and a reader
 * takes it for all of the project's checks unless told otherwise (#240). The
 * line straight under the headline names the areas the count covers, says
 * checks about security are left off on purpose, and links the README section
 * that says why. It says nothing of a record kept elsewhere, because there is
 * none.
 */
it('says under the headline what the count covers, and why security checks are left off', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  const line =
    '<p class="eyebrow scope">These are the project&#39;s checks in two areas: CI and Review. Checks about security, such as secret scanning, are left off a public ledger on purpose; <a href="https://github.com/async-digital-ltd/seen-to-fail#what-belongs-on-a-public-ledger">why</a>.</p>';
  expect(page).toContain(`</h1>\n${line}\n<div class="strip"`);
  expect(line).not.toMatch(/private|elsewhere|[–—]/);
});

/**
 * The areas in that line are read from the checks, in the order their cards
 * follow, so a check moved to a new area changes the line with it.
 */
it('names the areas in the line from the checks themselves', () => {
  const snapshot = fixtureSnapshot();
  const [first, second] = snapshot.checks;
  if (first === undefined || second === undefined) {
    throw new Error('The fixture holds two checks.');
  }
  const one = renderPage(
    {
      ...snapshot,
      checks: [
        { ...first, area: 'Code' },
        { ...second, area: 'Code' },
      ],
    },
    'en',
  );
  expect(one).toContain('checks in one area: Code. Checks about security');

  const three = renderPage(
    {
      ...snapshot,
      checks: [
        { ...first, area: 'Build' },
        { ...second, area: 'Published record' },
        { ...second, id: 'third', area: 'Code' },
      ],
    },
    'en',
  );
  const named =
    /checks in three areas: ([A-Za-z ]+), ([A-Za-z ]+) and ([A-Za-z ]+)\./.exec(
      three,
    );
  expect(named?.slice(1).sort()).toEqual(['Build', 'Code', 'Published record']);

  const none = renderPage({ ...snapshot, checks: [] }, 'en');
  expect(none).toContain(
    '<p class="eyebrow scope">Checks about security, such as secret scanning',
  );
});

/**
 * The link goes to a README heading on GitHub, which turns the heading's words
 * into its anchor. Nothing can ask GitHub what anchor it made, so this reads
 * the README and makes the anchor the same way: a renamed heading fails here
 * rather than leaving the link to land at the top of the page.
 */
it('links an anchor that a heading in the README makes', () => {
  const readme = readFileSync(join(repositoryRoot, 'README.md'), 'utf8');
  const anchors = [...readme.matchAll(/^#{1,6} (.+)$/gm)].map((match) =>
    (match[1] ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9 -]/g, '')
      .replaceAll(' ', '-'),
  );
  expect(publicLedgerAnchor).toBe('what-belongs-on-a-public-ledger');
  expect(anchors).toContain(publicLedgerAnchor);
});

it('holds the same statuses the filter knows in its reading order, and no others', () => {
  expect([...publishedStatusOrder].sort()).toEqual([...STATUSES].sort());
});

it('names every check, and counts each status beside its word', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  expect(page).toContain('A check with a catch behind it');
  expect(page).toContain('A check nobody has planted anything for');
  expect(page).toContain('✓ Proven 1');
  expect(page).toContain('? Unproven 1');
  expect(page).toContain('✕ Broken 0');
  expect(page).toContain('! Stale 0');
  expect(page).toContain('○ Unarmed 0');
});

/**
 * The first thing a reader is told is the result, so the headline is worked
 * out from the tally rather than written, and a page with fewer proven checks
 * says fewer.
 */
it('leads with how many checks have been seen to catch a planted defect', () => {
  const snapshot = fixtureSnapshot();
  expect(renderPage(snapshot, 'en')).toContain(
    '<span class="result">1 of 2</span> checks have been seen to catch a planted defect',
  );
  const fewer = {
    ...snapshot,
    statusCounts: { ...snapshot.statusCounts, Proven: 0, Unproven: 2 },
  };
  expect(renderPage(fewer, 'en')).toContain(
    '<span class="result">0 of 2</span> checks have been seen to catch a planted defect',
  );
});

it('shows a run with what was planted and what was expected', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  expect(page).toContain('A type error.');
  expect(page).toContain('The type check fails.');
  expect(page).toContain('10 Sep 2026');
});

it('prints a day as a reader says it, without a time zone moving it', () => {
  expect(readableDay('2026-09-01', 'en')).toBe('1 Sep 2026');
  expect(readableDay('2026-12-31', 'en')).toBe('31 Dec 2026');
  expect(() => readableDay('not a day', 'en')).toThrow();
});

/**
 * A status is explained by tapping it rather than by a legend, so every status
 * has its explanation on the page, and every pill that shows a status opens
 * that status's explanation and no other. Stale's sentence carries the
 * threshold the build used, not a number written into the page.
 */
it('explains every status from the pill that shows it', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  for (const status of publishedStatusOrder) {
    expect(page).toContain(`<div popover id="means-${status}"`);
    expect(page).toContain(`popovertarget="means-${status}"`);
  }
  expect(page).toContain(
    `Its last proof is older than ${String(fixtureSnapshot().staleAfterDays)} days.`,
  );
  const targets = [...page.matchAll(/popovertarget="([^"]+)"/g)].map(
    (match) => match[1],
  );
  const popovers = new Set(
    [...page.matchAll(/<div popover id="([^"]+)"/g)].map((match) => match[1]),
  );
  for (const target of targets) {
    expect(popovers.has(target)).toBe(true);
  }
  const pills = [
    ...page.matchAll(
      /popovertarget="means-([^"]+)"><span class="pill pill-([^" ]+)/g,
    ),
  ];
  expect(pills).toHaveLength(targets.length);
  for (const [, opens, shows] of pills) {
    expect(opens).toBe(shows);
  }
});

/**
 * Checks are grouped by their area, and the areas are read proof first: the
 * area with the larger share of its checks proven comes before the one with
 * less, whatever their names.
 */
it('groups checks by area, the best proven area first', () => {
  const snapshot = fixtureSnapshot();
  const proven = snapshot.checks.find((check) => check.status === 'Proven');
  const unproven = snapshot.checks.find((check) => check.status === 'Unproven');
  if (proven === undefined || unproven === undefined) {
    throw new Error('The fixture holds two checks.');
  }
  const page = renderPage(
    {
      ...snapshot,
      checks: [
        { ...unproven, area: 'A first by name' },
        { ...proven, area: 'Z last by name' },
      ],
    },
    'en',
  );
  expect(page.indexOf('Z last by name')).toBeGreaterThan(-1);
  expect(page.indexOf('Z last by name')).toBeLessThan(
    page.indexOf('A first by name'),
  );
  expect(page).toContain('1 of 1 proven');
  expect(page).toContain('0 of 1 proven');
});

/**
 * The link back to the commit is what makes a published run checkable: a reader
 * who doubts it can read the diff that recorded it.
 */
it('links each run to the commit that recorded it', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain(
    'https://github.com/async-digital-ltd/seen-to-fail/commit/1234567890abcdef1234567890abcdef12345678',
  );
});

it('names the commit it was built from', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain(
    fixtureCommit.slice(0, 7),
  );
});

/**
 * A check whose tell nobody has written down is the thing this product exists
 * to make visible, so the page has to say so rather than leave a gap a reader
 * reads as "fine".
 */
it('says so where nobody has written something down', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain(
    'Nobody has written this down',
  );
});

it('says that the filter language is not on the page and where it is', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  expect(page).toContain('no filter bar');
  expect(page).toContain('locally');
});

/**
 * The one property that makes this a published record rather than a deployed
 * application. A script would mean something on the page is worked out in the
 * reader's browser, after the build, with nothing naming a commit for it.
 */
it('carries no script at all', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).not.toMatch(/<script/i);
});

/**
 * What a crawler reads in the head (#254): British English, the page's own
 * address as canonical, and the icons.
 */
it('gives its language, its canonical address and its icons', () => {
  const page = renderPage(fixtureSnapshot(), 'en');
  const head = page.slice(0, page.indexOf('</head>'));

  expect(page).toContain('<html lang="en-GB">');
  expect(
    [...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map(
      (match) => match[1],
    ),
  ).toEqual([livePage]);
  const icons = [
    ...head.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]*)"/g),
  ].map((match) => match[1]);
  expect(icons.sort()).toEqual([...iconFilenames].sort());
});

/** The icons the page names are the files committed beside the renderer. */
it('names icons that are committed beside the renderer', () => {
  for (const icon of iconFilenames) {
    expect(
      readFileSync(join(repositoryRoot, 'packages/server/src/ledger', icon))
        .length,
    ).toBeGreaterThan(0);
  }
});

/**
 * Seven destinations and no eighth: a commit in this repository, the run a
 * replay named, the export beside the page, the repository itself, the README
 * section on what belongs on a public ledger (#240), the studio that built
 * it, and the page of the person who directed it. The page's own address and its preview image are also
 * written out, absolute, in the link-preview tags (#237); they are not places
 * the page sends a reader, but they are addresses on it, so they are named
 * here too. So are the icons beside the page (#254), which a browser shows
 * but which send a reader nowhere. Nothing here is fetched; these are places a reader can
 * go, and the list is closed so that a page which started reaching somewhere
 * else would fail rather than be noticed by somebody reading the HTML. Every
 * link is held to it, and so is every absolute address, which also lets the
 * SVG namespace through because it is not a link.
 *
 * The replay's ledger is the one rendered, because it is the one with a link
 * that is not a commit. Rendering the other would let a page that dropped the
 * run link pass.
 */
it('links only to a commit, a run a record named, the export, the repository, its public-ledger section, the studio, the person who directed it or another product', () => {
  const page = renderPage(fixtureSnapshot(fixtureContentsFromAReplay()), 'en');
  const urls = [...page.matchAll(/https?:\/\/[^"'\s]+/g)].map(
    (match) => match[0],
  );

  const repository = 'https://github.com/async-digital-ltd/seen-to-fail';
  const studio = 'https://async-digital.com';
  const director = 'https://nashy.solutions/';
  const why = `${repository}#what-belongs-on-a-public-ledger`;
  expect(urls).toContain(fixtureReplayRunUrl);
  expect(urls).toContain(why);
  expect(urls).toContain(repository);
  expect(urls).toContain(studio);
  expect(urls).toContain(director);
  expect(urls).toContain(livePage);
  expect(urls).toContain(livePreview);
  const hrefs = [...page.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  const exported = 'ledger.json';
  expect(hrefs).toContain(exported);
  // The page in Welsh (#284), by its address for a crawler and by its
  // filename for a reader.
  const welshPage = `${livePage}index.cy.html`;
  const welshLink = 'index.cy.html';
  expect(urls).toContain(welshPage);
  expect(hrefs).toContain(welshLink);
  expect(urls).toContain('https://coworker.async-digital.com/');
  for (const url of [...urls, ...hrefs]) {
    if (
      url === welshPage ||
      url === welshLink ||
      url === fixtureReplayRunUrl ||
      url === repository ||
      url === why ||
      url === studio ||
      url === director ||
      url === livePage ||
      url === livePreview ||
      url === exported ||
      onwardAddresses.includes(url ?? '') ||
      (iconFilenames as readonly string[]).includes(url ?? '') ||
      url === 'http://www.w3.org/2000/svg'
    ) {
      continue;
    }
    expect(url).toMatch(
      /^https:\/\/github\.com\/async-digital-ltd\/seen-to-fail\/commit\//,
    );
  }
});

/**
 * Where each run came from, on the page, for both answers.
 *
 * "By hand" is rendered as plainly as "by replay", because the absence of a
 * word is the one thing a reader cannot tell from a page that failed to render
 * it, and by hand is the answer that says the proof does not keep itself.
 */
it('says where every run came from', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain('By hand');

  const replayed = renderPage(
    fixtureSnapshot(fixtureContentsFromAReplay()),
    'en',
  );
  expect(replayed).toContain('By replay (scheduled)');
  expect(replayed).not.toContain('By hand');
});

/**
 * Two commits can appear in one row and they are different facts: the commit a
 * replay ran against, and the commit that recorded the run afterwards. The
 * page names both, so neither is told from the other by position alone.
 */
it('names the commit a replay ran against apart from the one that recorded it', () => {
  const page = renderPage(fixtureSnapshot(fixtureContentsFromAReplay()), 'en');

  expect(page).toContain(`/commit/${fixtureReplayCommit}`);
  expect(page).toContain('/commit/1234567890abcdef1234567890abcdef12345678');
  expect(page).toContain('Ran against');
  expect(page).toContain('Recorded in');
});

/**
 * The tool and version that scored a replay sit beside the run (#101), in both
 * languages, read from the record. A replay recorded before tools were names
 * none, and the page guesses none for it.
 */
it('names the tool and version that scored a replay, and none for one recorded before tools were', () => {
  const ledger = fixtureSnapshot(fixtureContentsFromAReplay());
  expect(renderPage(ledger, 'en')).toContain(
    `Scored by ${fixtureReplayTool} ${fixtureReplayToolVersion}.`,
  );
  expect(renderPage(ledger, 'cy', fixtureRecordWelsh)).toContain(
    `Sgoriwyd gan ${fixtureReplayTool} ${fixtureReplayToolVersion}.`,
  );

  const before = {
    ...ledger,
    checks: ledger.checks.map((check) => ({
      ...check,
      runs: check.runs.map((run) => ({
        ...run,
        tool: null,
        toolVersion: null,
      })),
    })),
  };
  const page = renderPage(before, 'en');
  expect(page).toContain('By replay');
  expect(page).not.toContain('Scored by');
});

/**
 * A run that settled nothing, on the page it is published to.
 *
 * The page it is published to is where somebody finds out that a plant has
 * stopped applying, so three things have to be on it: that the run settled
 * nothing, why, and how old the evidence behind the status really is. The
 * status itself is unchanged, and that is asserted too, because a page that
 * moved it would be the failure this outcome exists to stop.
 */
it('shows a run that settled nothing, its reason, and the day the status is read from', () => {
  const page = renderPage(
    fixtureSnapshot(
      fixtureContentsWithAnUnsettledRun(),
      fixtureSummariesWithAnUnsettledRun(),
    ),
    'en',
  );

  expect(page).toContain('settled nothing');
  expect(page).toContain(escapeHtml(fixtureUnsettledReason));
  expect(page).toContain(
    'Its status is read from 10 Sep 2026, the last run that settled anything.',
  );
  expect(page).toContain('<span class="run-day">16 Sep 2026</span>');
  // Read from the catch, not from the run that settled nothing.
  expect(page).toContain('1 settled nothing');
  expect(page).toContain('<span class="pill pill-Proven">✓ Proven</span>');
});

/**
 * A reason is shown as it was written, and a writer may leave off its full
 * stop. The notice then adds one, so the reason does not run on into the
 * sentence after it, and a reason that already ends in one gets no second.
 */
it('ends a reason written without a full stop before the next sentence starts', () => {
  const snapshot = fixtureSnapshot(
    fixtureContentsWithAnUnsettledRun(),
    fixtureSummariesWithAnUnsettledRun(),
  );
  const unstopped = fixtureUnsettledReason.replace(/\.$/u, '');
  const withoutStop = {
    ...snapshot,
    checks: snapshot.checks.map((check) => ({
      ...check,
      runs: check.runs.map((run) =>
        run.inconclusiveReason === null
          ? run
          : { ...run, inconclusiveReason: unstopped },
      ),
    })),
  };

  expect(renderPage(withoutStop, 'en')).toContain(
    `${escapeHtml(unstopped)}. Its status is read from`,
  );
  // The Welsh is the entry's, and an entry may leave its full stop off too.
  const welshReason = fixtureRecordWelsh.get(fixtureUnsettledReason) ?? '';
  const welshUnstopped = new Map([
    ...fixtureRecordWelsh,
    [unstopped, welshReason.replace(/\.$/u, '')],
  ]);
  expect(renderPage(withoutStop, 'cy', welshUnstopped)).toContain(
    'felly ni thorrwyd dim. Mae ei statws',
  );
  expect(renderPage(snapshot, 'cy', fixtureRecordWelsh)).toContain(
    'felly ni thorrwyd dim. Mae ei statws',
  );
  expect(renderPage(snapshot, 'en')).toContain(
    `${escapeHtml(fixtureUnsettledReason)} Its status is read from`,
  );
});

/**
 * The fact beside a check's name says what it leaves out.
 *
 * On a check where nothing settled nothing the figure is absent, and that is
 * safe only because the catches and the run count are both shown, so a reader
 * can see nothing is held back. Both sides are asserted so the absence is a
 * decision rather than a figure that got lost.
 */
it('names the runs that settled nothing only when there are some', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain('Caught 1 of 1');
  expect(renderPage(fixtureSnapshot(), 'en')).toContain('Never planted');
  // The footer explains the outcome whatever is recorded, so what is absent
  // from a page with none of them is the figure rather than the words.
  expect(renderPage(fixtureSnapshot(), 'en')).not.toContain(
    '0 settled nothing',
  );

  expect(
    renderPage(
      fixtureSnapshot(
        fixtureContentsWithAnUnsettledRun(),
        fixtureSummariesWithAnUnsettledRun(),
      ),
      'en',
    ),
  ).toContain('Caught 1 of 2, 1 settled nothing');
});

/**
 * A check with a run behind it and no observation, against one with neither.
 *
 * Neither has an observation, so the "Last seen" line cannot be what separates
 * them, and a reader still has to be able to tell a check something was
 * planted for from one nothing has ever been done to. The run is taken in both
 * shapes it comes in: one that caught, which also moves the status, and one
 * that settled nothing, which leaves the check reading Unarmed exactly like a
 * check with neither, so only the fact beside the name and the list of planted
 * defects are left to tell them apart. Each check is read inside its own
 * section, so a page that said the right words about the wrong check fails.
 */
it('tells a check with a run and no observation apart from one with neither', () => {
  const snapshot = fixtureSnapshot();
  const caught = snapshot.checks.find((check) => check.id === 'first-check');
  const observed = snapshot.checks.find((check) => check.id === 'second-check');
  const unsettledRun = fixtureSnapshot(
    fixtureContentsWithAnUnsettledRun(),
    fixtureSummariesWithAnUnsettledRun(),
  )
    .checks.find((check) => check.id === 'first-check')
    ?.runs.find((run) => run.outcome === 'inconclusive');
  if (
    caught === undefined ||
    observed === undefined ||
    unsettledRun === undefined
  ) {
    throw new Error(
      'The fixture holds two checks and a run that settled nothing.',
    );
  }
  // The fixture's caught check has a run and no observation; this test is
  // only about that pair if it still does.
  expect(caught.runs).toHaveLength(1);
  expect(caught.observations).toHaveLength(0);

  const unsettled: PublishedCheck = {
    ...caught,
    id: 'unsettled-check',
    name: 'A check whose only run settled nothing',
    status: 'Unarmed',
    runCount: 1,
    caughtCount: 0,
    inconclusiveCount: 1,
    lastCaughtOn: null,
    lastRunOn: unsettledRun.runOn,
    lastSettledOn: null,
    runs: [unsettledRun],
  };
  const neither: PublishedCheck = {
    ...observed,
    id: 'bare-check',
    name: 'A check with no run and no observation',
    status: 'Unarmed',
    lastSeenArmedOn: null,
    lastArmed: null,
    observations: [],
  };
  const page = renderPage(
    {
      ...snapshot,
      checks: [...snapshot.checks, unsettled, neither],
      statusCounts: { ...snapshot.statusCounts, Unarmed: 2 },
    },
    'en',
  );
  const section = (id: string): string => {
    const match = new RegExp(
      `<details class="check" id="${id}">[\\s\\S]*?</details>`,
    ).exec(page);
    if (match === null) {
      throw new Error(`The page has no section for ${id}.`);
    }
    return match[0];
  };

  const bare = section('bare-check');
  expect(bare).toContain('<span class="pill pill-Unarmed">');
  expect(bare).toContain('Never planted');
  expect(bare).toContain('None yet.');

  const proven = section('first-check');
  expect(proven).toContain('<span class="pill pill-Proven">');
  expect(proven).toContain('Caught 1 of 1');

  const nothingSettled = section('unsettled-check');
  expect(nothingSettled).toContain('<span class="pill pill-Unarmed">');
  expect(nothingSettled).toContain('Caught 0 of 1, 1 settled nothing');

  for (const withARun of [proven, nothingSettled]) {
    expect(withARun).toContain('Planted defects, newest first');
    expect(withARun).not.toContain('Never planted');
    expect(withARun).not.toContain('None yet.');
  }
});

/**
 * The "Last seen" line reports one observation: the latest, which heads the
 * list beneath it and is the one the build holds the derivation to. Its day and
 * its reading both come from that observation. The summary also carries the
 * last day a check was seen switched on, which answers a different question,
 * and a line that took its day from there printed a day the check was on
 * beside the word off, or said a check seen only switched off had never been
 * observed (#215).
 */
it('names the day of the latest observation on the last seen line, on or off', () => {
  const snapshot = fixtureSnapshot();
  const observed = snapshot.checks.find((check) => check.id === 'second-check');
  const [seenOn] = observed?.observations ?? [];
  if (observed === undefined || seenOn === undefined) {
    throw new Error('The fixture holds a check seen switched on.');
  }
  // The fixture's observed check was seen switched on once, on 1 September,
  // and its summary says so; the two checks below are only built on that if
  // it still is.
  expect(seenOn.armed).toBe(true);
  expect(seenOn.observedOn).toBe('2026-09-01');
  expect(observed.lastSeenArmedOn).toBe('2026-09-01');

  const onThenOff: PublishedCheck = {
    ...observed,
    id: 'on-then-off-check',
    name: 'A check seen switched on and later seen switched off',
    lastSeenArmedOn: '2026-09-01',
    lastArmed: false,
    observations: [
      {
        ...seenOn,
        id: 'on-then-off-latest',
        observedOn: '2026-09-20',
        armed: false,
      },
      seenOn,
    ],
  };
  const onlyOff: PublishedCheck = {
    ...observed,
    id: 'only-off-check',
    name: 'A check only ever seen switched off',
    lastSeenArmedOn: null,
    lastArmed: false,
    observations: [
      {
        ...seenOn,
        id: 'only-off-latest',
        observedOn: '2026-09-05',
        armed: false,
      },
    ],
  };
  const page = renderPage(
    {
      ...snapshot,
      checks: [...snapshot.checks, onThenOff, onlyOff],
      statusCounts: { ...snapshot.statusCounts, Unproven: 3 },
    },
    'en',
  );
  const lastSeenLine = (id: string): string => {
    const match = new RegExp(
      `<details class="check" id="${id}">[\\s\\S]*?<dt>Last seen</dt><dd>([\\s\\S]*?)</dd>`,
    ).exec(page);
    if (match?.[1] === undefined) {
      throw new Error(`The page has no last seen line for ${id}.`);
    }
    return match[1];
  };

  expect
    .soft(lastSeenLine('second-check'))
    .toBe(`Seen switched on, ${readableDay('2026-09-01', 'en')}.`);
  expect
    .soft(lastSeenLine('on-then-off-check'))
    .toBe(`Seen switched off, ${readableDay('2026-09-20', 'en')}.`);
  expect
    .soft(lastSeenLine('only-off-check'))
    .toBe(`Seen switched off, ${readableDay('2026-09-05', 'en')}.`);
  expect
    .soft(lastSeenLine('first-check'))
    .toBe('<span class="muted">Not yet observed.</span>');
});

/**
 * A record is text somebody wrote and the page is a document. A check named
 * with a tag should read as a check named with a tag.
 */
it('escapes what a record holds rather than letting it close a tag', () => {
  const contents = fixtureContents();
  const [first, ...rest] = contents.checks;
  if (first === undefined) {
    throw new Error('The fixture has no checks.');
  }
  const page = renderPage(
    buildSnapshot({
      contents: {
        ...contents,
        checks: [
          { ...first, record: { ...first.record, name: '<script>alert(1)' } },
          ...rest,
        ],
      },
      summaries: fixtureSummaries(),
      ledgerPath: 'ledger',
      repository: 'async-digital-ltd/seen-to-fail',
      builtFrom: fixtureCommit,
      builtOn: '2026-09-18',
      staleAfterDays: 30,
      recordingCommits: new Map(),
      kindsCaught: new Map(),
    }),
    'en',
  );

  expect(page).not.toMatch(/<script/i);
  expect(page).toContain(escapeHtml('<script>alert(1)'));
});

/**
 * Where a replay's free text is allowed to land on the published page.
 *
 * `inconclusiveReason` is the one field on a run whose words come from a
 * program rather than from a person, and #67 hands it canfail's own `detail`
 * verbatim. `escapeHtml` escapes `& < > " '`, which is enough in a text node
 * and enough in a quoted attribute, and is not enough in three places that are
 * not the same as each other: an unquoted attribute, where escaping the quotes
 * buys nothing; a URL-valued attribute, where escaping never touches the
 * scheme; and a script or style context, where it does nothing whatever.
 *
 * So the property worth holding is structural rather than about characters: the
 * text reaches the document as a text node and nowhere else. The marker below
 * is looked for everywhere it appears, and each appearance is required to sit
 * after a `>` rather than inside a tag. A page that moved the reason into an
 * attribute would still escape it and would still fail here.
 */
const hostileReason =
  'ZZREASONZZ the anchor said "a" & <b>b</b>\' onmouseover=alert(1) javascript:alert(2)';

/** Every place the marker appears, and whether each sits in a text node. */
function marksInTextNodes(page: string, marker: string): boolean[] {
  const places: boolean[] = [];
  for (
    let at = page.indexOf(marker);
    at !== -1;
    at = page.indexOf(marker, at + 1)
  ) {
    const opened = page.lastIndexOf('<', at);
    const closed = page.lastIndexOf('>', at);
    places.push(closed > opened);
  }
  return places;
}

it('renders a replay reason as a text node, never inside a tag', () => {
  const contents = fixtureContentsWithAnUnsettledRun();
  const unsettled = contents.runs.at(-1);
  if (unsettled === undefined) {
    throw new Error('The fixture has no run that settled nothing.');
  }
  const page = renderPage(
    fixtureSnapshot(
      {
        ...contents,
        runs: [
          ...contents.runs.slice(0, -1),
          {
            ...unsettled,
            record: { ...unsettled.record, inconclusiveReason: hostileReason },
          },
        ],
      },
      fixtureSummariesWithAnUnsettledRun(),
    ),
    'en',
  );

  // The reason is on the page twice: once in the run's row, once in the note
  // about the latest run. Both have to be text nodes, and the designed number
  // is asserted so that a render dropping one of them is a failure rather than
  // a shorter list that still passes.
  const places = marksInTextNodes(page, 'ZZREASONZZ');
  expect(places).toHaveLength(2);
  expect(places).toEqual([true, true]);

  expect(page).toContain(escapeHtml(hostileReason));
  expect(page).not.toMatch(/<b>/i);
  expect(page).not.toMatch(/<script/i);
});

/**
 * The not-found page (#283). GitHub Pages serves it for every address with
 * nothing behind it, and a reader can arrive there from a page in either
 * language, so it says the same things in English and then in Welsh. The Welsh
 * half was once the lesser one on the studio's own site, plain text under an
 * English headline, so each half is held here to the same parts in the same
 * order: a label, a headline, the line under it, and the way home.
 */
it('says it in English and then in Welsh, with the same parts in each half', () => {
  const page = renderNotFoundPage(fixtureSnapshot());
  const welshAt = page.indexOf('<section class="hero" lang="cy">');
  expect(welshAt).toBeGreaterThan(0);
  const englishAt = page.indexOf('<section class="hero">');
  expect(englishAt).toBeGreaterThan(0);
  expect(englishAt).toBeLessThan(welshAt);

  const halves = [
    page.slice(englishAt, welshAt),
    page.slice(welshAt, page.indexOf('</main>')),
  ];
  const parts = halves.map((half) =>
    [...half.matchAll(/<(p|h1)(?: class="([a-z]+)")?>/g)].map(
      (match) => `${match[1] ?? ''}.${match[2] ?? ''}`,
    ),
  );
  expect(parts[0]).toEqual(['p.eyebrow', 'h1.', 'p.idea', 'p.']);
  expect(parts[1]).toEqual(parts[0]);

  expect(halves[0]).toContain('<h1>Page not found</h1>');
  expect(halves[1]).toContain('<h1>Methu dod o hyd i’r dudalen</h1>');
  expect(halves[1]).toContain('Gwall 404');

  // Each half's way home is the page in its own language (#284). The Welsh one
  // used to go to the English page and say it was in English only.
  expect(halves[0]).toContain('<a href="/">Go to the home page</a>');
  expect(halves[1]).toContain('<a href="/index.cy.html">Ewch i’r hafan</a>');
  expect(halves[1]).not.toContain('Saesneg');
});

/**
 * It is served at whatever address was missed, so a relative address on it
 * would resolve under that address. Every address starts at the root or is
 * absolute.
 */
it('starts every address on the not-found page at the root', () => {
  const page = renderNotFoundPage(fixtureSnapshot());
  const addresses = [...page.matchAll(/\b(?:href|src)="([^"]*)"/g)].map(
    (match) => match[1] ?? '',
  );
  expect(addresses.length).toBeGreaterThan(0);
  for (const address of addresses) {
    expect(address).toMatch(/^(?:\/(?!\/)|https:\/\/)/);
  }
  const icons = [
    ...page.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]*)"/g),
  ].map((match) => match[1]);
  expect(icons.sort()).toEqual(iconFilenames.map((icon) => `/${icon}`).sort());
});

/**
 * It asks search engines to leave it out, which is what keeps it off the
 * sitemap and out of the published-output check's list of pages served, and it
 * stays a document like the page.
 */
it('keeps the not-found page out of search, with no script', () => {
  const page = renderNotFoundPage(fixtureSnapshot());
  expect(page).toContain('<meta name="robots" content="noindex">');
  expect(page).toContain('<html lang="en-GB">');
  expect(page).not.toMatch(/<script/i);
});

/**
 * A plant that applies and changes behaviour no check sees stays a miss: the
 * ledger cannot tell it from a weak check, so the help text says so (#294).
 * The Welsh page says the same, held in the Welsh tests.
 */
it('says in its help text that a plant no check sees is recorded as missed', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain(
    'but that the check does not see, is recorded as Missed too: the ledger cannot tell that from a weak check.',
  );
});

/** The fixture with the first check seen to catch these kinds, through the snapshot. */
function caughtKinds(kinds: readonly PlantKind[]): PublishedLedger {
  return fixtureSnapshot(
    fixtureContents(),
    fixtureSummaries(),
    new Map([[ledgerCheckUuid('first-check'), kinds]]),
  );
}

/** The kinds a check's facts list on a page, in the order the page lists them. */
function kindsListed(page: string, checkId: string): string[] {
  const start = page.indexOf(`<details class="check" id="${checkId}">`);
  const section = page.slice(start, page.indexOf('</details>', start));
  const list = /<ul class="kinds">(.*?)<\/ul>/u.exec(section)?.[1] ?? '';
  return [...list.matchAll(/<li>([^<]*)<\/li>/gu)].map(
    (match) => match[1] ?? '',
  );
}

/**
 * A check's facts list each kind of planted defect it has caught (#295), and a
 * check that has caught no declared kind shows no label and no list at all.
 */
it('lists every kind a check caught, and nothing for a check that caught none', () => {
  const page = renderPage(caughtKinds(['wrong-answer', 'crash']), 'en');

  expect(kindsListed(page, 'first-check')).toStrictEqual([
    'Wrong answer',
    'Crash',
  ]);
  expect(page.split('<dt>Kinds of defect caught</dt>')).toHaveLength(2);

  const none = renderPage(fixtureSnapshot(), 'en');
  expect(none).not.toContain('Kinds of defect caught');
  expect(none).not.toContain('<ul class="kinds">');
});

/**
 * The help text says where a kind comes from: its plant's author declared it,
 * and the ledger did not work it out (#295). The Welsh page says the same,
 * held in the Welsh tests.
 */
it('says in its help text that a kind is declared by the plant’s author, not inferred', () => {
  expect(renderPage(fixtureSnapshot(), 'en')).toContain(
    '<p>The kind of a planted defect, such as a wrong answer or a crash, is declared by whoever wrote the plant and is not worked out by the ledger. A check lists only the kinds of the defects it caught.</p>',
  );
});

it('shows the manual trigger in both languages', () => {
  const records = fixtureContentsFromAReplay();
  const ledger = fixtureSnapshot({
    ...records,
    runs: records.runs.map((entry) => ({
      ...entry,
      record: { ...entry.record, trigger: 'workflow_dispatch' },
    })),
  });
  expect(renderPage(ledger, 'en')).toContain('By replay (run on request)');
  expect(renderPage(ledger, 'cy', fixtureRecordWelsh)).toContain(
    'wedi’i redeg ar gais',
  );
});

it('tags the English name in the Welsh header, and only there', () => {
  const ledger = fixtureSnapshot();
  expect(renderPage(ledger, 'cy', fixtureRecordWelsh)).toContain(
    '<span class="name" lang="en">Seen to Fail</span>',
  );
  expect(renderPage(ledger, 'en')).toContain(
    '<span class="name">Seen to Fail</span>',
  );
});

it('says a record with no commit is not committed yet, as a sentence of its own', () => {
  const ledger = fixtureSnapshot(fixtureContentsFromAReplay());
  const english = renderPage(ledger, 'en');
  const welsh = renderPage(ledger, 'cy', fixtureRecordWelsh);
  expect(english).toContain('Not committed yet.');
  expect(english).not.toContain('Recorded in <span');
  expect(welsh).toContain('Heb ei ymrwymo eto.');
  expect(welsh).not.toContain('Cofnodwyd yn <span');
});
