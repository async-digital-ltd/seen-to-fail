# Tests

<!-- generated: contributor-commands, by pnpm readme from the checks job in .github/workflows/ci.yml -->

```sh
pnpm typecheck
pnpm lint
pnpm lint:workflows
pnpm format:check
pnpm test
pnpm test:plugin
```

<!-- end generated: contributor-commands -->

The repository is a pnpm workspace, and these are its packages:

<!-- generated: packages, by pnpm readme from packages/ and each package's own description -->

- `packages/filter`: The filter language, imported by both the server and the web client so that neither one depends on the other.
- `packages/replay`: Reads a replay tool's report and says what runs it means. It writes nothing, reads no files and knows nothing about a database.
- `packages/server`: The GraphQL API.
- `packages/web`: The React client, built with Vite.

<!-- end generated: packages -->

`typecheck` and `test` run inside every package. `lint` and `format:check` run
once over the whole tree from the repository root. `pnpm format` rewrites files
in place instead of reporting on them.

`lint:workflows` reads every file in `.github/workflows` as a GitHub Actions
workflow with [actionlint](https://github.com/rhysd/actionlint), and the shell
in each of their `run:` steps with ShellCheck. Nothing else reads
`.github/workflows/record-run.yml` or `.github/workflows/replay.yml` as a
workflow before it runs, and neither runs on a pull request
([#157](https://github.com/async-digital-ltd/seen-to-fail/issues/157)). It
then reads every tracked shell script under `scripts/` with the same
ShellCheck, because several of CI's steps are one of those scripts and
actionlint reads only the shell written inside a workflow
([#191](https://github.com/async-digital-ltd/seen-to-fail/issues/191)).
Between the two it refuses any `uses:` in a workflow that is not pinned to a
full 40-character commit SHA, because actionlint accepts a tag such as
`@v7` after an action's name and a tag can be moved
([#235](https://github.com/async-digital-ltd/seen-to-fail/issues/235)).
Dependabot proposes each new pin as a pull request, from
`.github/dependabot.yml`. It downloads both tools from their release pages on every run, so it needs a
network connection, and refuses either one unless its SHA-256 matches the pin
in `scripts/lint-workflows.sh`.

The browser journey starts the real API and Vite proxy and uses a new, empty
database on the configured PostgreSQL test server. The test role needs
permission to create databases. Install Chromium once with
`pnpm exec playwright install --only-shell chromium`, then run
`pnpm test:browser` with local ports 4000 and 4173 available. The test creates
a check in the browser, reads it back, and tries the same name again. The
runner drops its temporary database after the test. In CI, the Browser journey
job runs this test with its own PostgreSQL service. The checks job builds the
Pages artifact independently.

The server's resolver types and the client's typed queries are generated from
`packages/server/schema.graphql` and checked in. After changing the schema or a
`.graphql` query in `packages/web`, run `pnpm codegen`. CI runs
`pnpm codegen:check`, which regenerates both, fails when the result differs
from what git holds, and then puts the generated files back as git holds them,
so after a failure run `pnpm codegen` to write them.

The commands above, the list of packages and the list of CI's steps below are
written from the tree rather than by hand. `pnpm readme` rewrites them from
`.github/workflows/ci.yml` and from each package's `package.json`, and a test
fails while any of them differs from what it would write, so a change to either
source needs `pnpm readme` run before it will pass. A recorded run moves none
of them, so a branch with runs on it needs no hand step. The replay counts,
which a run does move, are printed by `pnpm ledger:counts` rather than
committed (#270). So the `Replay a plant` and `Record a run` workflows run no
generator after writing their runs (#271), and `scripts/stage-record.sh`
refuses the commit if anything outside `ledger/` changed.

Each Vitest worker that needs application tables creates a temporary database
on the PostgreSQL server named by `TEST_DATABASE_URL`. Its role needs permission
to create databases. The worker runs the migrations there, empties its tables
between tests and drops the database when it finishes. Files can run in parallel
without clearing another worker's rows. The reset-script tests create and drop
their own probe databases on the same server after the parallel files finish. Database-backed tests fail if
PostgreSQL is unavailable. The status rules in [how-it-works.md](how-it-works.md)
are tested that way, one fixture per rule, so a rule deleted from the SQL takes at least one test down with it.

An interrupted runner or a timeout during database setup can leave temporary databases behind. Once all test runs
on that server have stopped, list candidates in `psql` with the query below.
Check the owner and name before removing a leftover with `dropdb` on the same server.

```sql
SELECT datname, pg_get_userbyid(datdba) AS owner
FROM pg_database
WHERE datname ~ '^stf_(worker_[0-9a-f]{32}|[0-9a-f]{32}_reset_probe_(dev|test|shared|other))$';
```

The checks job in `.github/workflows/ci.yml` runs these steps in order.
It runs the commands at the top of this section between applying the migrations
and starting the server.

<!-- generated: ci-steps, by pnpm readme from the checks job in .github/workflows/ci.yml -->

1. Check out the repository
2. Install pnpm
3. Install Node
4. Install dependencies
5. Check the generated types are current
6. Create the databases
7. Apply migrations
8. Type check
9. Lint
10. Lint the workflows
11. Check formatting
12. Test
13. Test the plugin's hook
14. Check the server starts
15. Build the client
16. Check the client bundle against its baseline
17. Check the ledger reads
18. Build the published ledger
19. Check the published output
20. Keep the published ledger as an artefact
21. Hand the published ledger to Pages, only if `github.event_name == 'push' && github.ref == 'refs/heads/main'`

<!-- end generated: ci-steps -->

Starting the server is `scripts/check-server-starts.sh`, and it is what proves
the entry point loads: the tests put requests through the handler and never run
it. The script waits up to 30 seconds for `/health`, then sends one GraphQL
query, stops the server, and requires that nothing answers on its address
afterwards, so an answer from some other process on the port fails the check.
It runs the same way locally. Building the client is what proves the page
reaches the code: the tests import modules, and only the bundler starts from
`packages/web/index.html`. The bundle check then measures what that build
wrote, in bytes, against `packages/web/bundle-baseline.json`, and fails when
the JavaScript, the CSS or the whole build grows more than the baseline's
tolerance past it. When the build shrinks it passes and says so:
`pnpm build:web && pnpm bundle:ratchet` lowers the baseline to match, and is
the only command that rewrites it. It cannot raise a number, so a change that
needs the bundle to grow edits the file by hand and says why
([#246](https://github.com/async-digital-ltd/seen-to-fail/issues/246)). The
ledger steps read the records, build the published page from them, and check
what came out: the page, the export and
the preview image, naming the commit CI is running against, with no script, no
`noindex`, link-preview tags that point at the live address, and a line under
the headline that scopes its count and links a heading the README has. Since
[#254](https://github.com/async-digital-ltd/seen-to-fail/issues/254) it also
holds what a crawler reads: `lang="en-GB"`, a canonical link to the live
address, icons that are files beside the page, a `robots.txt` naming the
sitemap, and a `sitemap.xml` listing every page served and nothing else. Since
[#284](https://github.com/async-digital-ltd/seen-to-fail/issues/284) it holds
the page in Welsh beside it: there, `lang="cy"`, built from the same commit,
canonical at its own address, and paired with the English page by hreflang and
by a link each way. The build refuses any record text with no Welsh in
`packages/server/src/ledger/record-welsh.ts`, and both it and the published-output
check refuse a Welsh page that names a month or a day in English outside code.
