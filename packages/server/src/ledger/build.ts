import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Client } from 'pg';

import { countChecksByStatus } from '../database/checks.ts';
import { listKindsCaughtForChecks } from '../database/kinds.ts';
import { selectRows } from '../database/rows.ts';
import type { IsoDate } from '../database/rows.ts';
import { listCheckSummaries } from '../database/summaries.ts';
import { STALE_AFTER_DAYS } from '../staleness.ts';
import { ledgerCheckUuid, ledgerFileUuid } from './identity.ts';
import { describeIssues, loadLedger } from './load.ts';
import type { LedgerContents } from './load.ts';
import {
  robotsFilename,
  renderRobots,
  renderSitemap,
  sitemapFilename,
} from './discovery.ts';
import { onwardPictures } from './onward.ts';
import {
  iconFilenames,
  languagePageFilenames,
  notFoundFilename,
  previewImageFilename,
  renderExport,
  renderNotFoundPage,
  renderPages,
} from './page.ts';
import { publishingRefusals } from './publishable.ts';
import { welshRefusals } from './record-text.ts';
import type { RecordWelsh } from './record-text.ts';
import { buildSnapshot } from './snapshot.ts';
import type { PublishedLedger } from './snapshot.ts';
import { disagreements, LedgerDisagreementError } from './verify.ts';
import type { DatabaseTotals } from './verify.ts';
import type { PageLanguage } from './words.ts';

/**
 * The build: files in the repository to a page nothing has to serve.
 *
 * The database is not a store here, it is the derivation. The recorded runs are
 * loaded into it, the status of every check is read back out of the same SQL
 * function the running app reads, and what is published is what that function
 * said. Deriving a status in the exporter instead would be a second
 * implementation of the one rule this product is about, and the two would
 * disagree the first time either was edited.
 *
 * Nothing is published until the whole thing has been checked against itself.
 * The records are checked before the database is touched, then written into it;
 * the page and the export are built in memory from what the database says,
 * compared with the records they came from, and only then put on disk. A build
 * that disagrees with its own record therefore leaves the database replaced and
 * publishes nothing, rather than publishing the disagreement.
 */

/**
 * The files the build writes, under the output directory. The page is written
 * once in English and once in Welsh (#284), from the same snapshot in the same
 * run, so the two cannot describe different records.
 */
export const pageFilename = languagePageFilenames.en;
export const welshPageFilename = languagePageFilenames.cy;
export const exportFilename = 'ledger.json';
export {
  iconFilenames,
  notFoundFilename,
  previewImageFilename,
  robotsFilename,
  sitemapFilename,
};

/**
 * The pages the build writes, which is the list the sitemap is drawn from: the
 * page in each of its languages. A page added goes here and is listed by the
 * same change. The not-found page (#283) is written too, and is not one of
 * these: it asks search engines to leave it out, so a sitemap that listed it
 * would contradict it.
 */
export const pageFilenames = [pageFilename, welshPageFilename] as const;

/**
 * The files committed beside the renderer and copied out as they are: the
 * link-preview image, the icons (#254) and the pictures on the cards that link
 * to other products. Nothing about them comes from the
 * record, so there is nothing for the build to check them against; the
 * published-output check reads them off disk.
 */
const copiedFilenames = [
  previewImageFilename,
  ...iconFilenames,
  ...onwardPictures,
];

/** Thrown when the ledger itself is refused, naming every issue. */
export class LedgerRefusedError extends Error {
  constructor(description: string) {
    super(`The ledger was refused, so nothing was published:\n${description}`);
    this.name = 'LedgerRefusedError';
  }
}

export interface BuildOptions {
  /** The ledger directory, as a path this process can read. */
  readonly directory: string;
  /** Where that directory sits in the repository, such as `ledger`. */
  readonly ledgerPath: string;
  /** Where to write the page and the export. */
  readonly outputDirectory: string;
  /** The owner and repository the commit links point into. */
  readonly repository: string;
  /** The commit the build is running against. */
  readonly builtFrom: string;
  /** The commit that added each file, keyed by its path in the repository. */
  readonly recordingCommits: ReadonlyMap<string, string>;
  /** The day the statuses are read as of. */
  readonly asOf: IsoDate;
  /**
   * The ids of the checks cleared for publication, which in this repository is
   * `publishableCheckIds`. Required rather than defaulted, so that no caller can
   * build a page without saying which checks it may carry (#280).
   */
  readonly publishableCheckIds: readonly string[];
  /**
   * The Welsh for the records' text, which in this repository is
   * `recordWelsh` in record-welsh.ts. Required for the same reason as the
   * list above: no caller can build the pages without saying where the Welsh
   * page's text comes from (#284).
   */
  readonly recordWelsh: RecordWelsh;
  /** The threshold they are read against. Defaults to the app's own. */
  readonly staleAfterDays?: number;
}

export interface BuildResult {
  readonly ledger: PublishedLedger;
  /** The English page, which is the site's index. */
  readonly page: string;
  /** The page in every language it is published in, the English one included. */
  readonly pages: Readonly<Record<PageLanguage, string>>;
  /** The files written, as absolute paths. */
  readonly written: readonly string[];
}

/**
 * Empties the three ledger tables, checks, test runs and arming observations,
 * and writes the whole ledger into them, in one transaction. Saved filters are
 * left alone: they are not part of the record.
 *
 * The build owns this database. It replaces what is there rather than adding to
 * it, because the ledger is the record in full and a row left over from a
 * previous build would be published as though somebody had recorded it.
 *
 * The ids are derived from the records' own names rather than generated, so the
 * same ledger always produces the same ids and the export can point a run back
 * at the file it came from.
 */
async function writeLedgerToDatabase(
  client: Client,
  ledgerPath: string,
  contents: LedgerContents,
): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(
      'TRUNCATE TABLE checks, test_runs, arming_observations RESTART IDENTITY CASCADE',
    );

    for (const entry of contents.checks) {
      await client.query(
        `INSERT INTO checks (id, key, name, area, protects, how_to_tell_armed)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          ledgerCheckUuid(entry.record.id),
          entry.record.id,
          entry.record.name,
          entry.record.area,
          entry.record.protects,
          entry.record.howToTellArmed,
        ],
      );
    }

    for (const entry of contents.runs) {
      await client.query(
        `INSERT INTO test_runs
           (id, check_id, run_on, planted, expected, outcome,
            inconclusive_reason, note,
            source, source_commit, source_run_url, plant_kind,
            tool, tool_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          ledgerFileUuid(`${ledgerPath}/${entry.file}`),
          ledgerCheckUuid(entry.record.checkId),
          entry.record.runOn,
          entry.record.planted,
          entry.record.expected,
          entry.record.outcome,
          entry.record.inconclusiveReason,
          entry.record.note,
          entry.record.source,
          entry.record.sourceCommit,
          entry.record.sourceRunUrl,
          entry.record.kind,
          entry.record.tool,
          entry.record.toolVersion,
        ],
      );
    }

    for (const entry of contents.observations) {
      await client.query(
        `INSERT INTO arming_observations
           (id, check_id, observed_on, armed, note)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          ledgerFileUuid(`${ledgerPath}/${entry.file}`),
          ledgerCheckUuid(entry.record.checkId),
          entry.record.observedOn,
          entry.record.armed,
          entry.record.note,
        ],
      );
    }

    await client.query('COMMIT');
  } catch (cause) {
    await client.query('ROLLBACK');
    throw cause;
  }
}

/** How many rows each table holds, counted rather than assumed. */
async function countRows(client: Client): Promise<DatabaseTotals> {
  const [row] = await selectRows<{
    checks: string;
    runs: string;
    observations: string;
  }>(
    client,
    `SELECT
       (SELECT count(*) FROM checks) AS checks,
       (SELECT count(*) FROM test_runs) AS runs,
       (SELECT count(*) FROM arming_observations) AS observations`,
  );
  if (row === undefined) {
    throw new Error('Counting the ledger rows returned nothing.');
  }
  // count() is bigint, which the driver hands back as text rather than risk a
  // number that cannot hold it. A ledger with more records than a double can
  // count is not a thing.
  return {
    checks: Number(row.checks),
    runs: Number(row.runs),
    observations: Number(row.observations),
  };
}

/**
 * Builds the published ledger and writes it, or refuses and writes nothing.
 *
 * The client is passed in rather than opened here, so the tests can hand it the
 * test database and the script can hand it the development one. Whichever it
 * is, its three ledger tables are emptied.
 */
export async function buildLedger(
  client: Client,
  options: BuildOptions,
): Promise<BuildResult> {
  const staleAfterDays = options.staleAfterDays ?? STALE_AFTER_DAYS;

  const loaded = await loadLedger({
    directory: options.directory,
    today: options.asOf,
  });
  if (!loaded.ok) {
    throw new LedgerRefusedError(describeIssues(loaded.issues));
  }

  // A check nobody has cleared for publication stops the build here, before
  // the database is touched, rather than only in a test the build never runs
  // (#280). The list is the one #234 added; see publishable.ts.
  const refusals = publishingRefusals(
    loaded.contents.checks.map((entry) => entry.record.id),
    options.publishableCheckIds,
  );
  if (refusals.length > 0) {
    throw new LedgerRefusedError(refusals.join('\n'));
  }

  // A record whose text has no Welsh, or Welsh that cannot be printed beside
  // it, stops the build here too, before the database is touched and before
  // either page is drawn (#284). Neither page is written, so the site keeps
  // both at their last good version: the English is never published alone,
  // and never stands in on the Welsh page.
  const untranslated = welshRefusals(
    loaded.contents,
    options.ledgerPath,
    options.recordWelsh,
  );
  if (untranslated.length > 0) {
    throw new LedgerRefusedError(untranslated.join('\n'));
  }

  await writeLedgerToDatabase(client, options.ledgerPath, loaded.contents);

  const summaries = await listCheckSummaries(
    client,
    options.asOf,
    staleAfterDays,
  );
  const snapshot = buildSnapshot({
    contents: loaded.contents,
    summaries,
    ledgerPath: options.ledgerPath,
    repository: options.repository,
    builtFrom: options.builtFrom,
    builtOn: options.asOf,
    staleAfterDays,
    recordingCommits: options.recordingCommits,
    kindsCaught: await listKindsCaughtForChecks(
      client,
      summaries.map((summary) => summary.checkId),
    ),
  });
  const pages = renderPages(snapshot, options.recordWelsh);
  const page = pages.en;

  const found = disagreements({
    contents: loaded.contents,
    snapshot,
    pages,
    ledgerPath: options.ledgerPath,
    databaseTotals: await countRows(client),
    statusTotals: await countChecksByStatus(
      client,
      options.asOf,
      staleAfterDays,
    ),
    summaries,
    recordWelsh: options.recordWelsh,
  });
  if (found.length > 0) {
    throw new LedgerDisagreementError(found);
  }

  await mkdir(options.outputDirectory, { recursive: true });
  const pagePath = join(options.outputDirectory, pageFilename);
  const exportPath = join(options.outputDirectory, exportFilename);
  await writeFile(pagePath, page, 'utf8');
  const welshPagePath = join(options.outputDirectory, welshPageFilename);
  await writeFile(welshPagePath, pages.cy, 'utf8');
  await writeFile(exportPath, renderExport(snapshot), 'utf8');
  const notFoundPath = join(options.outputDirectory, notFoundFilename);
  await writeFile(notFoundPath, renderNotFoundPage(snapshot), 'utf8');
  const robotsPath = join(options.outputDirectory, robotsFilename);
  await writeFile(robotsPath, renderRobots(), 'utf8');
  const sitemapPath = join(options.outputDirectory, sitemapFilename);
  await writeFile(
    sitemapPath,
    renderSitemap(pageFilenames, snapshot.builtOn),
    'utf8',
  );
  const copiedPaths: string[] = [];
  for (const filename of copiedFilenames) {
    const target = join(options.outputDirectory, filename);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(
      fileURLToPath(new URL(`./${filename}`, import.meta.url)),
      target,
    );
    copiedPaths.push(target);
  }

  return {
    ledger: snapshot,
    page,
    pages,
    written: [
      pagePath,
      welshPagePath,
      exportPath,
      notFoundPath,
      robotsPath,
      sitemapPath,
      ...copiedPaths,
    ],
  };
}
