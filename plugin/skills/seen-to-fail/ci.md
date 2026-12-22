# Add the replay workflow

`canfail.json` says what each check was seen to catch on the day it was written.
This file adds one GitHub Actions workflow that plants every declared defect
again each week, through
[canfail-action](https://github.com/async-digital-ltd/canfail-action), so a
check that stops catching its plant turns a job red.

## 1. See that there is something to replay

- `canfail.json` exists at the root and declares at least one break. If it does
  not, say so and stop: `/seen-to-fail` with no argument writes it. The action
  refuses a declaration with no breaks.
- The repository is hosted on GitHub. The action runs nowhere else.
- No workflow already uses `canfail-action`. If one does, change nothing, and
  report its pin beside the pin in the template below.

## 2. Copy how CI sets up

The replay has to run each declared command the way CI runs it, or its verdicts
say nothing about CI. Read `.github/workflows/` and find the job that runs the
commands `canfail.json` declares. Copy from it, character for character:

- `runs-on`. The action supports Linux and macOS runners only.
- The checkout step's pin.
- Every step the checks need before they can run: the toolchain and its
  version, the package manager, the dependency install with its lockfile flag,
  and any `services`, environment and database set-up.

Leave out what the checks do not need: caches, uploads, deploys, anything that
writes. If `canfail.json` marks the checks one runner cannot run with a boolean
key, such as `"needsXcode": true`, pass that key's name as the action's `skip`
input. Otherwise every declared check runs.

## 3. Pin every action by commit

Every `uses:` line names a full commit, with the release tag in a comment beside
it. A tag can be moved to other code by whoever can write to that repository,
and a commit cannot.

- An action the project already pins by commit: copy its line.
- Any other action: look up its release commit now.

  ```sh
  git ls-remote --tags --sort=-v:refname https://github.com/OWNER/REPO
  ```

  Take the newest full release tag, which that order puts first. Where the
  list carries a second line for that tag ending `^{}`, the tag is annotated
  and that line holds the commit: use it. The line without `^{}` is then the
  tag object, which is not a commit. A commit written from memory is a guess,
  so every pin comes from that list.

- `canfail-action` itself: the pin in the template, as it stands. Its
  requirements file at that commit is the one `/seen-to-fail` installs from, so
  a verdict on a developer's machine and a verdict in CI come from the same
  versions.

## 4. Write the workflow

Write `.github/workflows/canfail.yml`, or `canfail-replay.yml` if that name is
taken:

```yaml
name: Canfail

# Plants every defect canfail.json declares and fails when a check no longer
# catches its own.
on:
  schedule:
    - cron: '23 5 * * 1'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  canfail:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@COMMIT # TAG
        with:
          persist-credentials: false
      # The project's own set-up steps go here, copied with their pins.
      - uses: async-digital-ltd/canfail-action@8ead9b4fdc34df83fa5d468e1fb6d664401d5ffd # v1.0.1
```

What each part is for, so that a change to one is a decision:

- **`schedule` and `workflow_dispatch`** are the default: one run a week, at a
  minute off the hour, when fewer runs are queued, and a button for a run
  wanted sooner. Add a `pull_request` trigger only if the user asks.
- **`permissions: contents: read`** is all the job needs. It reads the
  repository and writes nothing.
- **`persist-credentials: false`** keeps the checkout's token out of the
  working copy. The job then runs the project's own code with defects planted
  in it, and nothing after the checkout needs a token.
- **`timeout-minutes`** sits above the time the whole declaration took to run
  locally, plus the set-up.
- **The action's inputs** are left at their defaults, which read `canfail.json`
  at the root. It fails the job when the tree is dirty before or after
  planting, when `canfail` could not run, and when a verdict differs from the
  declaration. Its README lists the rest.

Check the file with the project's workflow linter if it has one. Leave the
commit and the push to the user's usual route.

## 5. Tell the user what they are getting

Say each of these plainly, in the reply that shows the new file:

- **What a run costs.** `gh repo view --json visibility` says which applies. A
  private repository spends its plan's Actions minutes on every run, once a
  week and on each dispatch, and a run beyond the plan's allowance is billed
  where the account allows spending. A public repository on GitHub's standard
  hosted runners spends none. Give the length of the local run as the size of
  one run.
- **It is unproven.** The workflow has not run, and a first green run will not
  show that it can go red. The control is one dispatch from a branch where one
  `expect` is changed to a pattern that cannot match: the action must fail with
  the result `mismatch`.
- **Schedules have two limits.** GitHub runs a schedule from the default branch
  only, so nothing runs until the file is merged. In a public repository it
  switches every schedule off after 60 days with no activity in the
  repository.
- **What was not copied** from CI, and any check passed to `skip`.
