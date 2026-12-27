import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  listArmingObservationsForChecks,
  listRunsForChecks,
} from '../database/checks.ts';
import { listCheckSummaries } from '../database/summaries.ts';
import { useTestDatabase } from '../testing/test-database.ts';
import { writeTemporaryLedger } from '../testing/ledger.ts';
import {
  buildLedger,
  exportFilename,
  iconFilenames,
  LedgerRefusedError,
  notFoundFilename,
  pageFilename,
  previewImageFilename,
  robotsFilename,
  sitemapFilename,
  welshPageFilename,
} from './build.ts';
import { onwardPictures } from './onward.ts';
import type { BuildResult } from './build.ts';
import { ledgerCheckUuid, ledgerFileUuid } from './identity.ts';
import { loadLedger } from './load.ts';
import { recordRun } from './record.ts';
import { shownTexts } from './record-text.ts';
import type { RecordWelsh } from './record-text.ts';
import type { PublishedLedger } from './snapshot.ts';

/**
 * The build, end to end, against a real PostgreSQL: files in a directory, in
 * through the migrations and the status function, out as a page and an export.
 *
 * The status rules are not retested here; they have their own tests. What is
 * tested is that the published output is the record, derived by the one
 * derivation, with nothing lost on the way and nothing invented.
 *
 * One thing is deliberately not tested here, and it is worth saying why. The
 * build refuses to publish when the record and the export disagree, and there
 * is no way to make them disagree through the build's inputs: the disagreement
 * would have to come from a fault in the exporter itself. So that guard is
 * tested against planted disagreements in verify.test.ts, over pages and
 * exports the real builder produced, and it has also been watched refusing a
 * defect planted in the exporter by hand, which is recorded as a run in this
 * repository's own ledger.
 */

const database = useTestDatabase();

/** The day every fixture below is read as of, and dated against. */
const asOf = '2026-09-18';

/** The commit the build pretends to be running against. */
const builtFrom = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/** The commit a recorded run pretends to have been recorded by. */
const recordedIn = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const repository = 'async-digital-ltd/seen-to-fail';

const check = {
  id: 'ci-lint',
  name: 'Lint',
  area: 'CI',
  protects: 'A lint rule being broken on main.',
  howToTellArmed: 'The step appears in the run list.',
};

/**
 * The ids of the checks a fixture ledger declares, read off its files.
 *
 * The fixtures below are about what the build publishes, not about which checks
 * it may publish, so each clears exactly the checks it declares. The list is
 * held against the ledger in the tests that plant a disagreement with it.
 */
async function declaredIds(directory: string): Promise<string[]> {
  const checks = join(directory, 'checks');
  const names = await readdir(checks).catch(() => []);
  return Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(
        async (name) =>
          (
            JSON.parse(await readFile(join(checks, name), 'utf8')) as {
              id: string;
            }
          ).id,
      ),
  );
}

/**
 * Welsh for every text a fixture ledger shows, read off its files (#284).
 *
 * The fixtures below are about what the build publishes, not about the Welsh
 * it publishes, so each is given an entry for every text it holds, the way
 * `declaredIds` clears every check it declares. Each entry is numbered rather
 * than copied from the English, so no English, and no English month, reaches
 * the Welsh page, and it keeps whatever the record marks as code. The refusal
 * of a text with no entry is tested below with an entry left out.
 */
async function welshFor(directory: string): Promise<RecordWelsh> {
  const loaded = await loadLedger({ directory, today: asOf });
  if (!loaded.ok) {
    return new Map();
  }
  const texts = [
    ...new Set(
      shownTexts(loaded.contents, 'ledger').map((text) => text.english),
    ),
  ];
  return new Map(
    texts.map((english, index) => {
      const code = english
        .split('`')
        .filter((_, part) => part % 2 === 1)
        .map((span) => ` \`${span}\``)
        .join('');
      return [english, `Testun Cymraeg ${String(index + 1)}${code}`];
    }),
  );
}

async function build(
  directory: string,
  recordingCommits: ReadonlyMap<string, string> = new Map(),
): Promise<BuildResult & { readonly outputDirectory: string }> {
  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  const result = await buildLedger(database.client(), {
    directory,
    ledgerPath: 'ledger',
    outputDirectory,
    repository,
    builtFrom,
    recordingCommits,
    asOf,
    publishableCheckIds: await declaredIds(directory),
    recordWelsh: await welshFor(directory),
  });
  return { ...result, outputDirectory };
}

it('publishes a check with the status the record gives it', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'runs/one.json': {
      checkId: 'ci-lint',
      runOn: '2026-09-18',
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });

  const { ledger } = await build(directory);
  expect(ledger.checks.map((published) => published.status)).toEqual([
    'Proven',
  ]);
  expect(ledger.statusCounts.Proven).toBe(1);
  const stored = await database
    .client()
    .query('SELECT key FROM checks WHERE id = $1', [ledgerCheckUuid(check.id)]);
  expect(stored.rows).toEqual([{ key: check.id }]);
});

/**
 * The case #77 is about: one check, one day, one plant caught and one missed.
 *
 * This is the ordinary shape of a dispatch with two declared plants, not an
 * edge case, and until the outcome became a sort key nothing in the record
 * decided it. The build writes every record in one transaction, so now() is the
 * same instant for all of them and created_at ties to the microsecond; the
 * ordering fell through to the id, which is an MD5 of the record's filename.
 * Which of Proven and Broken this page published was a comparison of two
 * digests.
 *
 * Two runs that both caught cannot tell a working tie-break from a broken one,
 * which is exactly why the defect was invisible: the ledger's own two same-day
 * runs of 19 September both caught. So this fixture is the discriminating one,
 * and the two filenames are not arbitrary. They are chosen so that the caught
 * run has both the larger uuid and the later filename, which are the two keys
 * the build used before this change: under the old rule this check published
 * Proven with the catch at the top of its table, and under the new one it
 * publishes Broken with the miss there. The assertion below that the caught
 * file really does outrank the missed one under both keys is the control. If a
 * future rename made them rank the other way, the status assertion would start
 * passing whatever the tie-break did, and the control fails first and says so
 * rather than leaving a test that proves nothing.
 *
 * It has been watched doing exactly that. The pair was first written against a
 * different day, and since a run's uuid is a digest of its whole path the two
 * then ranked the other way round: the control failed before the build ran, and
 * named the reason, rather than letting a fixture that had quietly stopped
 * discriminating go on reading as a pass.
 */
const oneDay = asOf;

/**
 * The file a run of a day is recorded in, named the way the recorder names one.
 *
 * Built by a function rather than written as two literals so that the control
 * below is a comparison made when the test runs. Narrowed to their literal
 * types, the compiler works the answer out itself and the lint rule that
 * forbids a condition with a known answer refuses the assertion, which would
 * leave the fixture's discriminating property asserted nowhere.
 */
function runFile(day: string, digest: string): string {
  return `runs/${day}-ci-lint-${digest}.json`;
}

const caughtFile = runFile(oneDay, 'c6ae1438288c');
const missedFile = runFile(oneDay, '4d4ae8cc6df8');

it('publishes the miss when one day holds a miss and a catch', async () => {
  // The control, asserted before the build so that a fixture that has stopped
  // discriminating is reported as that rather than as a status failure.
  expect(
    ledgerFileUuid(`ledger/${caughtFile}`) >
      ledgerFileUuid(`ledger/${missedFile}`),
  ).toBe(true);
  expect(caughtFile > missedFile).toBe(true);

  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    [caughtFile]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
    [missedFile]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A second rule violation.',
      expected: 'The lint step fails.',
      outcome: 'missed',
    },
  });

  const { ledger, page } = await build(directory);

  expect(ledger.checks.map((published) => published.status)).toEqual([
    'Broken',
  ]);
  expect(ledger.statusCounts.Broken).toBe(1);
  // The page reads the first run in the list as the latest one, so the list has
  // to agree with the status the database derived. Published the other way
  // round, the page would say Broken above a table headed by a catch.
  expect(ledger.checks[0]?.runs.map((run) => run.outcome)).toEqual([
    'missed',
    'caught',
  ]);
  expect(page).toContain('Broken');
});

/**
 * Two runs sharing a day and an outcome, which nothing recorded about them can
 * order, headed the same way on the published page, in the app, and in the
 * derivation.
 *
 * The status is the same whichever of them wins, so what is tested is which
 * row heads the table. The page used to break this tie by filename and the app
 * by id, and the two surfaces then listed the same rows in different orders.
 * The two filenames are chosen so that those keys disagree: the later filename
 * has the smaller uuid. The control asserts that before the build runs, so a
 * fixture that has stopped discriminating says so rather than passing whatever
 * the tie-break does.
 */
const tiedLaterFile = runFile(oneDay, 'cccccccccccc');
const tiedEarlierFile = runFile(oneDay, 'aaaaaaaaaaaa');

it('heads the page, the app and the status with the same run when two runs tie', async () => {
  expect(tiedLaterFile > tiedEarlierFile).toBe(true);
  expect(
    ledgerFileUuid(`ledger/${tiedLaterFile}`) <
      ledgerFileUuid(`ledger/${tiedEarlierFile}`),
  ).toBe(true);

  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    [tiedLaterFile]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
    [tiedEarlierFile]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A second rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });

  const { ledger, page } = await build(directory);
  const published = ledger.checks[0]?.runs.map((run) => run.id);
  const inTheApp = (
    await listRunsForChecks(database.client(), [ledgerCheckUuid('ci-lint')])
  ).map((run) => run.id);
  const [summary] = await listCheckSummaries(database.client(), asOf);

  expect(published).toEqual(inTheApp);
  expect(published).toEqual([
    ledgerFileUuid(`ledger/${tiedEarlierFile}`),
    ledgerFileUuid(`ledger/${tiedLaterFile}`),
  ]);
  expect(summary?.latestSettledRunId).toBe(published?.[0]);
  // The rendered page, read rather than assumed to follow the export.
  const earlierOnPage = page.indexOf('A second rule violation.');
  expect(earlierOnPage).toBeGreaterThan(-1);
  expect(earlierOnPage).toBeLessThan(page.indexOf('A rule violation.'));
});

/** The file an observation of a day is recorded in, with a digest to tell two apart. */
function observationFile(day: string, digest: string): string {
  return `observations/${day}-ci-lint-${digest}.json`;
}

/**
 * Two observation files on one day whose filename order and id order
 * disagree: the later filename has the smaller uuid.
 *
 * The page used to break a tie on the day by filename, and the app and the
 * derivation by created_at and then id, which the build makes one instant for
 * every record. With these two names those keys put the pair in opposite
 * orders, so a surface still using either of them heads its list differently
 * from one using the rule. The tests below assert that before the build runs,
 * so a fixture that has stopped discriminating says so rather than passing
 * whatever the tie-break does.
 */
const observedEarlierFile = observationFile(oneDay, 'aaaaaaaaaaaa');
const observedLaterFile = observationFile(oneDay, 'eeeeeeeeeeee');

function expectObservationFilesToDiscriminate(): void {
  expect(observedLaterFile > observedEarlierFile).toBe(true);
  expect(
    ledgerFileUuid(`ledger/${observedLaterFile}`) <
      ledgerFileUuid(`ledger/${observedEarlierFile}`),
  ).toBe(true);
}

/**
 * Two observations sharing a day and what they found, which nothing recorded
 * about them can order, headed the same way on the published page, in the
 * app, and in the derivation.
 *
 * The status is the same whichever of them wins, so what is tested is which
 * row heads the list. Before the rule, the page headed it with the later
 * filename and the app and the derivation with the larger id.
 */
it('heads the page, the app and the derivation with the same observation when two tie', async () => {
  expectObservationFilesToDiscriminate();

  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    [observedEarlierFile]: {
      checkId: 'ci-lint',
      observedOn: oneDay,
      armed: true,
      note: 'Seen in the first run.',
    },
    [observedLaterFile]: {
      checkId: 'ci-lint',
      observedOn: oneDay,
      armed: true,
      note: 'Seen in the second run.',
    },
  });

  const { ledger, page } = await build(directory);
  const published = ledger.checks[0]?.observations.map(
    (observation) => observation.id,
  );
  const inTheApp = (
    await listArmingObservationsForChecks(database.client(), [
      ledgerCheckUuid('ci-lint'),
    ])
  ).map((observation) => observation.id);
  const [summary] = await listCheckSummaries(database.client(), asOf);

  expect(published).toEqual(inTheApp);
  expect(published).toEqual([
    ledgerFileUuid(`ledger/${observedEarlierFile}`),
    ledgerFileUuid(`ledger/${observedLaterFile}`),
  ]);
  expect(summary?.latestObservationId).toBe(published?.[0]);
  // The rendered page, read rather than assumed to follow the export.
  const firstOnPage = page.indexOf('Seen in the first run.');
  expect(firstOnPage).toBeGreaterThan(-1);
  expect(firstOnPage).toBeLessThan(page.indexOf('Seen in the second run.'));
});

/**
 * The planted disagreement #139 names: one check, one day, one observation
 * finding it on and one finding it off, and no runs, so the latest
 * observation alone decides between Unproven and Unarmed.
 *
 * The off reading is in the later file and has the smaller id. Under the old
 * keys the page listed it first, by filename, while the derivation read the
 * armed state from the on reading, by id: the page headed the check's list
 * with "switched off" under a status read from "switched on". Under the rule
 * every surface puts the off reading first, and the check reads Unarmed. A
 * rule that dropped the off-before-on key and kept the id would put the on
 * reading first everywhere and publish Unproven, which this also refuses.
 */
it('reads the armed state from the observation the page lists first when one day holds an off and an on', async () => {
  expectObservationFilesToDiscriminate();

  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    [observedEarlierFile]: {
      checkId: 'ci-lint',
      observedOn: oneDay,
      armed: true,
    },
    [observedLaterFile]: {
      checkId: 'ci-lint',
      observedOn: oneDay,
      armed: false,
    },
  });

  const { ledger, page } = await build(directory);
  const [published] = ledger.checks;
  const [listedFirst] = published?.observations ?? [];
  const [inTheApp] = await listArmingObservationsForChecks(database.client(), [
    ledgerCheckUuid('ci-lint'),
  ]);
  const [summary] = await listCheckSummaries(database.client(), asOf);

  expect(summary?.lastArmed).toBe(listedFirst?.armed);
  expect(summary?.latestObservationId).toBe(listedFirst?.id);
  expect(inTheApp?.id).toBe(listedFirst?.id);
  expect(listedFirst?.id).toBe(ledgerFileUuid(`ledger/${observedLaterFile}`));
  expect(listedFirst?.armed).toBe(false);
  expect(published?.lastArmed).toBe(false);
  expect(published?.status).toBe('Unarmed');
  const offOnPage = page.indexOf('Seen switched off.');
  expect(offOnPage).toBeGreaterThan(-1);
  expect(offOnPage).toBeLessThan(page.indexOf('Seen switched on.'));
});

/**
 * A run recorded by the step a job runs, appearing on the page, with the commit
 * that recorded it reachable from it. This is the whole path the story is
 * about, minus the job, and the job runs exactly this code.
 */
it('shows a run recorded by the recorder, and the commit that recorded it', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const recorded = await recordRun({
    directory,
    today: asOf,
    input: {
      checkId: 'ci-lint',
      runOn: asOf,
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });
  if (!recorded.ok) {
    throw new Error('The run was refused.');
  }

  const { page, ledger } = await build(
    directory,
    new Map([[`ledger/${recorded.file}`, recordedIn]]),
  );

  expect(page).toContain('A rule violation.');
  expect(page).toContain(
    `https://github.com/${repository}/commit/${recordedIn}`,
  );
  expect(ledger.checks[0]?.runs[0]?.sourceFile).toBe(`ledger/${recorded.file}`);
});

/**
 * The address a run carries is the check's id, and the name beside it is a
 * label. So a check can be renamed after runs have been recorded against it
 * and a run recorded before the rename still reaches it: its file is untouched,
 * the check publishes under the same id, and the page reads the new name over
 * the old evidence. A build that resolved by name would leave the run behind,
 * and the status with it.
 */
it("keeps a check's runs when its name changes, because a run names the id", async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const recorded = await recordRun({
    directory,
    today: asOf,
    input: {
      checkId: 'ci-lint',
      runOn: asOf,
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });
  if (!recorded.ok) {
    throw new Error('The run was refused.');
  }

  await writeFile(
    join(directory, 'checks', 'ci-lint.json'),
    `${JSON.stringify({ ...check, name: 'Lint on every pull request' }, null, 2)}\n`,
    'utf8',
  );

  const { ledger } = await build(directory);
  const [published] = ledger.checks;
  expect(published?.id).toBe('ci-lint');
  expect(published?.name).toBe('Lint on every pull request');
  expect(published?.status).toBe('Proven');
  expect(published?.runs.map((run) => run.sourceFile)).toEqual([
    `ledger/${recorded.file}`,
  ]);
});

/**
 * A run that settled nothing, all the way through: recorded by the step a job
 * runs, loaded into the database, read back through the status function, and
 * published.
 *
 * The check is Proven from a catch three weeks earlier and stays Proven with
 * a newer run that settled nothing against it. Every step between the file and
 * the page has its own tests; this is the one that says they agree with each
 * other, and it is the path a replay whose plant has stopped applying takes.
 */
it('publishes a run that settled nothing without moving the status', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const caught = await recordRun({
    directory,
    today: asOf,
    input: {
      checkId: 'ci-lint',
      runOn: '2026-08-28',
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });
  const toldNothing = await recordRun({
    directory,
    today: asOf,
    input: {
      checkId: 'ci-lint',
      runOn: asOf,
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'inconclusive',
      inconclusiveReason:
        'The anchor matches 0 times in the file and has to match once.',
      source: 'replay',
      trigger: 'schedule',
      sourceCommit: 'abcdefabcdefabcdefabcdefabcdefabcdefabcd',
      sourceRunUrl: 'https://ci.example.com/runs/91',
      tool: 'canfail',
      toolVersion: '0.2.1',
    },
  });
  if (!caught.ok || !toldNothing.ok) {
    throw new Error('A run was refused.');
  }

  const { page, ledger } = await build(directory);
  const published = ledger.checks[0];

  expect(published?.status).toBe('Proven');
  expect(published?.inconclusiveCount).toBe(1);
  expect(published?.caughtCount).toBe(1);
  expect(published?.missedCount).toBe(0);
  // The status is as old as the catch, and the newest run is the later one.
  expect(published?.lastSettledOn).toBe('2026-08-28');
  expect(published?.lastRunOn).toBe(asOf);
  expect(page).toContain('settled nothing');
  expect(page).toContain('The anchor matches 0 times in the file');
});

/**
 * The acceptance criterion this whole design turns on: the published statuses
 * are the database's, not a second implementation's. The database is asked
 * again here, by this test rather than by the build, and the two answers are
 * compared.
 */
it('publishes the statuses the check_summaries function derives', async () => {
  const directory = await writeTemporaryLedger({
    'checks/proven.json': { ...check, id: 'proven', name: 'Proven' },
    'checks/broken.json': { ...check, id: 'broken', name: 'Broken' },
    'checks/stale.json': { ...check, id: 'stale', name: 'Stale' },
    'checks/unproven.json': { ...check, id: 'unproven', name: 'Unproven' },
    'checks/unarmed.json': { ...check, id: 'unarmed', name: 'Unarmed' },
    'runs/proven.json': {
      checkId: 'proven',
      runOn: '2026-09-18',
      planted: 'A defect.',
      expected: 'It fails.',
      outcome: 'caught',
    },
    'runs/broken.json': {
      checkId: 'broken',
      runOn: '2026-09-18',
      planted: 'A defect.',
      expected: 'It fails.',
      outcome: 'missed',
    },
    'runs/stale.json': {
      checkId: 'stale',
      runOn: '2026-07-01',
      planted: 'A defect.',
      expected: 'It fails.',
      outcome: 'caught',
    },
    'observations/unproven.json': {
      checkId: 'unproven',
      observedOn: '2026-09-18',
      armed: true,
    },
  });

  const { ledger } = await build(directory);
  const derived = new Map(
    (await listCheckSummaries(database.client(), asOf)).map((summary) => [
      summary.checkId,
      summary,
    ]),
  );

  expect(ledger.checks).toHaveLength(5);
  for (const published of ledger.checks) {
    const summary = derived.get(ledgerCheckUuid(published.id));
    expect(summary).toBeDefined();
    expect(published.status).toBe(summary?.status);
    expect(published.runCount).toBe(summary?.runCount);
    expect(published.caughtCount).toBe(summary?.caughtCount);
    expect(published.lastCaughtOn).toBe(summary?.lastCaughtOn);
    expect(published.lastArmed).toBe(summary?.lastArmed);
  }

  // All five statuses, which is what makes this a test of the derivation rather
  // than of one branch of it.
  expect(
    [...new Set(ledger.checks.map((published) => published.status))].sort(),
  ).toEqual(['Broken', 'Proven', 'Stale', 'Unarmed', 'Unproven']);
});

/**
 * Nothing in the published output needs a running server: static files, no
 * script, and nothing fetched from anywhere else. The directory listing is part
 * of the claim, because a file nobody accounted for is a dependency nobody
 * accounted for. Beside the page and the export are the link-preview image the
 * page's `og:image` names (#237), held here because a page naming an image the
 * build did not write previews as a broken picture, and since #254 the icons
 * the page names, the robots.txt and the sitemap. Since #283 the not-found
 * page GitHub Pages serves for a missed address is there too, and since #284
 * the page in Welsh, written by the same run from the same snapshot and listed
 * in the sitemap beside the English one.
 */
it('writes a page in English and in Welsh, an export, the not-found page, the preview image, the icons, the pictures of other products, robots.txt and the sitemap, and nothing else', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const { outputDirectory, written } = await build(directory);
  const expected = [
    exportFilename,
    notFoundFilename,
    pageFilename,
    previewImageFilename,
    robotsFilename,
    sitemapFilename,
    welshPageFilename,
    ...iconFilenames,
    ...onwardPictures,
  ].sort();
  const files = (await readdir(outputDirectory, { recursive: true })).filter(
    (name) => name !== 'onward',
  );
  expect(files.sort()).toEqual(expected);
  expect(written).toHaveLength(expected.length);

  const sitemap = await readFile(
    join(outputDirectory, sitemapFilename),
    'utf8',
  );
  expect(sitemap).toContain(`<lastmod>${asOf}</lastmod>`);
  expect(
    [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]),
  ).toEqual([
    'https://seen-to-fail.async-digital.com/',
    'https://seen-to-fail.async-digital.com/index.cy.html',
  ]);

  const image = await readFile(join(outputDirectory, previewImageFilename));
  expect(image.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(image.readUInt32BE(16)).toBe(1200);
  expect(image.readUInt32BE(20)).toBe(630);

  const page = await readFile(join(outputDirectory, pageFilename), 'utf8');
  expect(page).not.toMatch(/<script/i);
  expect(page).not.toMatch(/fetch\(/);

  // The same record in both: the check's name, by its anchor, on each page.
  const welsh = await readFile(
    join(outputDirectory, welshPageFilename),
    'utf8',
  );
  expect(welsh).toMatch(/^<!doctype html>\n<html lang="cy">\n/u);
  expect(welsh).not.toMatch(/<script/i);
  expect(page).toContain('<details class="check" id="ci-lint">');
  expect(welsh).toContain('<details class="check" id="ci-lint">');

  const notFound = await readFile(
    join(outputDirectory, notFoundFilename),
    'utf8',
  );
  expect(notFound).toContain('<meta name="robots" content="noindex">');
  expect(notFound).not.toMatch(/<script/i);
  expect(sitemap).not.toContain(notFoundFilename);
});

it('writes an export the page was rendered from', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const { outputDirectory, ledger } = await build(directory);
  const written: PublishedLedger = JSON.parse(
    await readFile(join(outputDirectory, exportFilename), 'utf8'),
  ) as PublishedLedger;

  expect(written).toEqual(ledger);
});

/**
 * The build replaces the workspace rather than adding to it, so a record that
 * was taken out of the ledger is taken off the page. Without this, a run
 * deleted from the repository would keep being published from a row nobody can
 * see.
 */
it('publishes what the ledger holds now, not what it held before', async () => {
  const withARun = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'runs/one.json': {
      checkId: 'ci-lint',
      runOn: '2026-09-18',
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });
  await build(withARun);

  const withoutIt = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });
  const { ledger } = await build(withoutIt);

  expect(ledger.checks[0]?.runCount).toBe(0);
  expect(ledger.checks[0]?.status).toBe('Unarmed');
});

it('refuses a ledger that does not load, and writes nothing', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'runs/one.json': {
      checkId: 'ci-lint',
      runOn: '2026-09-18',
      planted: 'A rule violation.',
      expected: 'The lint step fails.',
      outcome: 'passed',
    },
  });

  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  await expect(
    buildLedger(database.client(), {
      directory,
      ledgerPath: 'ledger',
      outputDirectory,
      repository,
      builtFrom,
      recordingCommits: new Map(),
      asOf,
      publishableCheckIds: ['ci-lint'],
      recordWelsh: new Map(),
    }),
  ).rejects.toThrow(LedgerRefusedError);

  expect(await readdir(outputDirectory)).toEqual([]);
});

/**
 * The allowlist #234 added, held by the build itself rather than only by a test
 * the build never runs (#280). A check that is sound in every other way, filed
 * under an innocent area, is refused because nobody cleared it, and nothing is
 * written: not the page, and not the database the build derives it in.
 */
it('refuses a check nobody cleared for publication, and writes nothing', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'checks/ci-secret-scan.json': {
      id: 'ci-secret-scan',
      name: 'Secret scan',
      area: 'Code',
      protects: 'A credential being committed.',
      howToTellArmed: 'The step appears in the run list.',
    },
  });

  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  const client = database.client();
  await client.query('TRUNCATE TABLE checks RESTART IDENTITY CASCADE');
  await expect(
    buildLedger(client, {
      directory,
      ledgerPath: 'ledger',
      outputDirectory,
      repository,
      builtFrom,
      recordingCommits: new Map(),
      asOf,
      publishableCheckIds: ['ci-lint'],
      recordWelsh: await welshFor(directory),
    }),
  ).rejects.toThrow(
    /ci-secret-scan is declared in ledger\/checks\/ but is not on the list of checks safe to publish/u,
  );

  expect(await readdir(outputDirectory)).toEqual([]);
  const { rows } = await client.query('SELECT count(*)::int AS n FROM checks');
  expect(rows).toEqual([{ n: 0 }]);
});

it('refuses a list that clears a check nobody declares, and writes nothing', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });

  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  await expect(
    buildLedger(database.client(), {
      directory,
      ledgerPath: 'ledger',
      outputDirectory,
      repository,
      builtFrom,
      recordingCommits: new Map(),
      asOf,
      publishableCheckIds: ['ci-lint', 'ci-test'],
      recordWelsh: await welshFor(directory),
    }),
  ).rejects.toThrow(
    /ci-test is on the list of checks safe to publish, but no check in ledger\/checks\/ declares it/u,
  );

  expect(await readdir(outputDirectory)).toEqual([]);
});

/**
 * The refusal #284 ruled: a record whose text has no Welsh stops the build,
 * so neither page is written and the site keeps both at their last good
 * version. It names the text, quoted so it can be copied into the table, and
 * the record it came from, and it stops before the database is touched.
 *
 * Seen to fail both ways: the same ledger builds once its one missing entry
 * is written, so the refusal is about that entry and nothing else.
 */
it('refuses a record text with no Welsh, writes nothing, and builds once the entry is added', async () => {
  const planted = 'A rule violation nobody has translated.';
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'runs/one.json': {
      checkId: 'ci-lint',
      runOn: '2026-09-18',
      planted,
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });
  const complete = await welshFor(directory);
  const withoutOne = new Map(
    [...complete].filter(([english]) => english !== planted),
  );
  expect(withoutOne.size).toBe(complete.size - 1);

  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  const client = database.client();
  await client.query('TRUNCATE TABLE checks RESTART IDENTITY CASCADE');
  const options = {
    directory,
    ledgerPath: 'ledger',
    outputDirectory,
    repository,
    builtFrom,
    recordingCommits: new Map<string, string>(),
    asOf,
    publishableCheckIds: ['ci-lint'],
  };
  await expect(
    buildLedger(client, { ...options, recordWelsh: withoutOne }),
  ).rejects.toThrow(
    'ledger/runs/one.json, what was planted, has no Welsh: "A rule violation nobody has translated."',
  );
  expect(await readdir(outputDirectory)).toEqual([]);
  const { rows } = await client.query('SELECT count(*)::int AS n FROM checks');
  expect(rows).toEqual([{ n: 0 }]);

  const { written } = await buildLedger(client, {
    ...options,
    recordWelsh: complete,
  });
  expect(written).toContain(join(outputDirectory, pageFilename));
  expect(written).toContain(join(outputDirectory, welshPageFilename));
});

/**
 * Welsh that marks as code something the English does not print as it is,
 * such as a mistyped identifier, is refused the same way: neither page is
 * written.
 */
it('refuses Welsh whose code is not printed in the English, and writes nothing', async () => {
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
  });
  const recordWelsh = new Map(await welshFor(directory));
  recordWelsh.set(check.protects, 'Rheol lint yn cael ei thorri ar `mian`.');

  const outputDirectory = await mkdtemp(join(tmpdir(), 'seen-to-fail-site-'));
  await expect(
    buildLedger(database.client(), {
      directory,
      ledgerPath: 'ledger',
      outputDirectory,
      repository,
      builtFrom,
      recordingCommits: new Map(),
      asOf,
      publishableCheckIds: ['ci-lint'],
      recordWelsh,
    }),
  ).rejects.toThrow(
    'the Welsh marks `mian` as code once, and the English prints it as a word of its own 0 times',
  );
  expect(await readdir(outputDirectory)).toEqual([]);
});

/**
 * The kinds of defect a check has been seen to catch (#295), stored per run,
 * read back out of the database, and written into the export. Two caught kinds
 * are listed in the order of PLANT_KINDS whatever order the files are in, a
 * kind on a miss is not one, and a check with no catch lists none.
 */
it('publishes the kinds each check has been seen to catch, and none for a check with no catch', async () => {
  const replay = {
    source: 'replay',
    tool: 'canfail',
    toolVersion: '0.2.1',
    trigger: 'schedule',
    sourceCommit: '1234567890abcdef1234567890abcdef12345678',
    sourceRunUrl: 'https://ci.example.com/runs/91',
  };
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    'checks/ci-test.json': { ...check, id: 'ci-test', name: 'Tests' },
    [runFile(oneDay, 'aaaaaaaaaaaa')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A security plant.',
      expected: 'The lint step fails.',
      kind: 'security',
      outcome: 'caught',
      ...replay,
    },
    [runFile(oneDay, 'bbbbbbbbbbbb')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A wrong answer.',
      expected: 'The lint step fails.',
      kind: 'wrong-answer',
      outcome: 'caught',
      ...replay,
    },
    [runFile(oneDay, 'cccccccccccc')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A crash.',
      expected: 'The lint step fails.',
      kind: 'crash',
      outcome: 'missed',
      ...replay,
    },
    'runs/2026-09-18-ci-test-dddddddddddd.json': {
      checkId: 'ci-test',
      runOn: oneDay,
      planted: 'A typed-in plant.',
      expected: 'The tests fail.',
      outcome: 'caught',
    },
  });

  const { outputDirectory, ledger } = await build(directory);
  const written = JSON.parse(
    await readFile(join(outputDirectory, exportFilename), 'utf8'),
  ) as PublishedLedger;

  const byId = new Map(written.checks.map((one) => [one.id, one]));
  expect(byId.get('ci-lint')?.kindsCaught).toEqual([
    'wrong-answer',
    'security',
  ]);
  expect(byId.get('ci-test')?.kindsCaught).toEqual([]);
  expect(byId.get('ci-test')?.runs.map((run) => run.kind)).toEqual([null]);
  expect(written).toEqual(ledger);
});

/**
 * The tool and version that scored a replay (#101), stored in the row and
 * written into the export beside the run. A replay recorded before tools were,
 * and a run typed in by hand, carry neither, and the file of the first is read
 * exactly as it was written, with no tool key in it.
 */
it('stores and publishes the tool that scored a replay, and none for an older replay or a hand run', async () => {
  const replay = {
    source: 'replay',
    tool: 'canfail',
    toolVersion: '0.2.1',
    trigger: 'schedule',
    sourceCommit: '1234567890abcdef1234567890abcdef12345678',
    sourceRunUrl: 'https://ci.example.com/runs/91',
  };
  const directory = await writeTemporaryLedger({
    'checks/ci-lint.json': check,
    [runFile(oneDay, 'aaaaaaaaaaaa')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A replay scored by a named tool.',
      expected: 'The lint step fails.',
      outcome: 'caught',
      ...replay,
      tool: 'canfail',
      toolVersion: '0.2.1',
    },
    [runFile(oneDay, 'bbbbbbbbbbbb')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A replay from before tools were recorded.',
      expected: 'The lint step fails.',
      outcome: 'caught',
      source: 'replay',
      sourceCommit: replay.sourceCommit,
      sourceRunUrl:
        'https://github.com/async-digital-ltd/seen-to-fail/actions/runs/35585966476',
    },
    [runFile(oneDay, 'cccccccccccc')]: {
      checkId: 'ci-lint',
      runOn: oneDay,
      planted: 'A typed-in plant.',
      expected: 'The lint step fails.',
      outcome: 'caught',
    },
  });

  const { outputDirectory } = await build(directory);
  const written = JSON.parse(
    await readFile(join(outputDirectory, exportFilename), 'utf8'),
  ) as PublishedLedger;

  const tools = new Map(
    written.checks[0]?.runs.map((run) => [
      run.planted,
      [run.tool, run.toolVersion],
    ]),
  );
  expect(tools.get('A replay scored by a named tool.')).toEqual([
    'canfail',
    '0.2.1',
  ]);
  expect(tools.get('A replay from before tools were recorded.')).toEqual([
    null,
    null,
  ]);
  expect(tools.get('A typed-in plant.')).toEqual([null, null]);

  const stored = await database.client().query<{
    planted: string;
    tool: string | null;
    tool_version: string | null;
  }>('SELECT planted, tool, tool_version FROM test_runs ORDER BY planted');
  expect(stored.rows).toEqual([
    {
      planted: 'A replay from before tools were recorded.',
      tool: null,
      tool_version: null,
    },
    {
      planted: 'A replay scored by a named tool.',
      tool: 'canfail',
      tool_version: '0.2.1',
    },
    { planted: 'A typed-in plant.', tool: null, tool_version: null },
  ]);
});
