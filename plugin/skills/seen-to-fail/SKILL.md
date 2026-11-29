---
name: seen-to-fail
description: Plant the defect each check exists to catch, run it with canfail, and record in canfail.json the checks seen to fail. Use to prove a test, lint rule, hook or CI gate can fail, to re-run a plant a hook notice says is due, or with `ci` to add the workflow that replays canfail.json.
argument-hint: '[ci]'
---

# Seen to fail

A check that has never failed may be unable to fail, and it looks exactly like
one that works. The only way to tell the two apart is to plant the defect the
check exists to catch and watch what the check does. This skill surveys a
repository's checks, plants each one's defect in a real file, has `canfail` run
the check against it, and writes into `canfail.json` only the plants `canfail`
scored as caught.

A **plant** is one small edit to one file. `canfail` calls it a break, and the
text it replaces is its **anchor**. A check's **own defect** is the defect that
check exists to catch. Finding it is step 4, and it is the hard part.

The argument this run was given is between the quotes: "$ARGUMENTS".

- `ci`: read `ci.md`, which sits beside this file at
  `${CLAUDE_SKILL_DIR}/ci.md`, and follow it. Nothing below applies.
- Empty, or a placeholder nothing filled in: work through every step below, for
  every check.
- Anything else names the checks to cover, by a check's name or by the plant a
  hook notice named. Work through every step for those, and list the others in
  the report as not run.

## 1. Start from a clean tree

```sh
git status --porcelain --untracked-files=all
```

Go on only when that prints nothing. `canfail` breaks real files and puts them
back, and a restore can only be checked against a clean start. On any output at
all, an untracked file included, stop, show the output and change nothing. A
hook notice arrives in the middle of a change, when the tree is dirty by
definition: the re-run it asks for is owed once that change is committed.

Run the same command after every run of a check, by `canfail` or by hand. If it
prints anything, a plant did not come back or a check left a file behind, and
every later verdict would be about a tree nobody declared. Stop planting, put
the tree back to its commit, and name in the report the run that did it.

## 2. Get canfail

`canfail` is installed from the requirements file the CI action ships, at the
commit `ci.md` pins that action to, so a verdict here and a verdict in CI are
scored by the same versions. The file names `canfail` and the two packages its
verdicts rest on, each by version and by archive hash, and `--require-hashes`
makes pip refuse anything else.

Three directories are named in the commands of this skill by one word each:

- `DATA` is the plugin's data directory, `${CLAUDE_PLUGIN_DATA}`. The
  environment lives there and not in the repository being surveyed, because an
  untracked directory inside the repository makes the tree dirty. If that path
  is not an absolute path outside the repository, use a new directory from
  `mktemp -d` in its place and say so in the report.
- `WORK` is the work directory, a second new directory from `mktemp -d`, for
  the declarations and reports of this run.
- `ROOT` is the root of the repository.

Write each one out in full in every command. A shell variable does not last
from one command to the next, and some machines refuse a command whose program
is named through a variable.

```sh
mkdir -p DATA
curl -fsSL -o DATA/requirements.txt https://raw.githubusercontent.com/async-digital-ltd/canfail-action/8ead9b4fdc34df83fa5d468e1fb6d664401d5ffd/requirements.txt
python3 -m venv DATA/canfail-venv
DATA/canfail-venv/bin/python -m pip install --quiet --disable-pip-version-check --require-hashes -r DATA/requirements.txt
DATA/canfail-venv/bin/canfail --help
```

Run all five every time: on a second run pip finds the pinned versions in place
and changes nothing. That file is the only source. A plain `pip install canfail`
takes whatever is newest that day, and the two packages beneath it float with
it, so the same plant could be scored differently here and in CI.

This skill is written against `canfail` 0.2.1, which that file pins. Done when
the last command prints the usage text and exits 0.

## 3. Survey the checks

A **check** is a command that exits non-zero to refuse something. Find every one
the repository has: package scripts, make targets, CI workflow steps, git hooks
and hook managers, linter and formatter configuration, test commands. One
command reached by several routes is one check, and where the routes differ the
one CI runs is the check.

Give each check a row:

- its name, which is what it refuses, in the project's own words;
- its command, exactly as CI or the hook runs it, from the repository root.

A check that cannot run here still gets its row, marked not run, with what it
needs: a service, a secret, another operating system, or a host that runs it for
you, such as branch protection or a review bot.

Done when every script, target, workflow step, hook and configured tool has
either a row or one line saying why it is not a check, such as a build nothing
gates on or a formatter that only writes. A set-up step that can fail, such as a
migration or a database create, is a check only when no later check would fail
for the same reason. Otherwise it gets a line naming the check that covers it. A
rule set that is configured while no command runs it gets a line too: it is not
armed, and no plant can show otherwise.

## 4. Find each check's own defect

A check's own defect is the reason it exists: the thing that would go wrong
unseen if the check were deleted tomorrow. Its name rarely says. Read for it:

- **What the command really does.** Follow the script to the tool, then into
  the tool's configuration: which rules are on, which paths it covers, where
  its thresholds sit, what its tests assert, what it compares with what.
- **Why it was added.** `git log -S` on the script, the workflow step or the
  rule finds the commit that introduced it, and that commit, its pull request
  or its issue often names the incident the check was written after.

Then write the own defect as one sentence in two halves: what goes wrong, and
which other checks accept it.

> The retry loop tries a fourth time, which the linter and the type check
> accept.

The second half is the test of the first. A defect an earlier check also refuses
belongs to that check: planted here, it would show this check failing on
something it was never needed for, and say nothing about the gap only this check
covers. A mistyped key that the configuration validator refuses is the
validator's defect, though the start-up check would fail on it too. The start-up
check's own defect is whatever every step before it is green for. If you cannot
write the second half, you have not found this check's defect yet, so keep
reading its source.

What an own defect tends to look like, and what a plant's `expect` then names:

| The check                                      | Its own defect is usually                                                                                                | `expect` names                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Type check                                     | A value of the wrong type in code that still parses                                                                      | The compiler's error code and the file |
| Linter                                         | One rule the configuration turns on, broken in code the compiler accepts                                                 | The file and the rule's id             |
| Format check                                   | A slip in style that changes no behaviour and is more than whitespace                                                    | The formatter naming the file          |
| Tests                                          | Behaviour changed in the code under test, never in a test file, so that one test fails: a boundary moved, a case dropped | That test's name                       |
| Build or bundle                                | Something only the build reads: an entry path, an asset, an import nothing type checks                                   | The build's message for it             |
| Validator of records, schemas or workflows     | One malformed record or setting in a real file, of the sort it was written to refuse                                     | The validator's own sentence           |
| Ratchet or threshold                           | One measured figure pushed just past its tolerance, with a plant for each figure it holds                                | That figure's name                     |
| A step that runs the product, such as start-up | A failure every earlier step is green for                                                                                | The step's own line of refusal         |

Some checks have an own defect no plant can reach. A check that compares the
tree with what is committed, as a generated-code check does, catches a committed
defect, and a plant is never committed. A check that only a host runs has no
command to run here. Mark the row with which and why. Such a check is neither
blind nor caught.

Done when every row carries its sentence, or the reason no plant can reach it.

## 5. Read what is already declared

If `canfail.json` exists at the root, this run maintains it. Other tools read
that file, so everything already in it stays exactly as it is: every check,
every break, and every key this skill does not write, such as `checkId`,
`dependsOn` and `expectedVerdict`. Change it only with edits in place, never by
reading it in and writing it out again.

Run the file first, as step 7 says: the whole file, or with an argument naming
checks, a declaration holding those checks' entries copied out of it. This is
the re-run a hook notice asks for. An existing break is held to its
`expectedVerdict` when it has one and to `catches` when it has none.

- **A `look` whose reason is the anchor** is the one thing to repair in an
  existing break. Find where the text went, and change `replace`, and `with` to
  match, so that the same defect is planted in the same place. If the code the
  plant lived in is gone, report that and write no new plant under the old
  name.
- **Any other verdict that is not the one the break is held to** is a finding
  for the report, reason word for word, and nothing in the file changes. A
  check that used to catch its plant and now passes with it in is the most
  important line the report can carry.
- **A declared check whose plants do not plant its own defect**, as step 4 found
  it, is a finding too. Say what its plants show it catching and what they do
  not, and add nothing to it: which plant a check keeps is its owner's call.
- **A check the survey found and the file does not declare** is missing. Steps 6
  and 7 are for those.

A new entry carries only the keys step 6 names. If every existing check carries
a key this skill does not write, something in the project reads it: name the key
in the report as owed on the new entries, and do not guess a value.

With no `canfail.json`, every check in the survey is missing.

## 6. Write the plant

For each missing check, run its command once on the clean tree, keep everything
it printed in the work directory, and read four things off that run:

- **It exits 0.** A check that is red before anything is planted can prove
  nothing. Plant nothing for it and report it as red on a clean tree.
- **How long it took.** The check's `timeout`, in seconds, is three times that
  and at least 60.
- **A line it prints on every run, whether it passes or refuses.** That is the
  check's `evidence`. With it `canfail` can tell a check that ran and missed
  from one that never ran, and without it `blind` means either. For a command
  of chained steps, take the line from the last step: it is printed only once
  the steps before it have passed, so it shows the step the plant is aimed at
  ran.
- **The tree is still clean.** A check that writes files into the tree cannot be
  replayed in place. Put the tree back and mark the check not run.

Then write one plant: the smallest realistic edit that makes the check's own
defect true. Write a second only where one plant cannot separate two things the
check guards, such as a ratchet over two figures or a command of two chained
steps.

- **Real.** An edit a person could make and a reviewer could miss, in a source
  file git tracks and the check reads. Generated, vendored and lock files are
  not where the defect would be made, and git cannot show that an ignored file
  came back.
- **Aimed.** It gets through every check that runs before this one, so this
  check is the one that refuses it. For a command of chained steps, it gets
  through the first and is refused by the last.
- **Visible.** It changes something the check reads. A plant that changes only
  whitespace or comments changes nothing most checks can see, and Seen to
  Fail's own ledger refuses one outright.
- **Parseable.** The file still parses. A syntax error makes every check fail,
  and `canfail` scores `wrong-failure` whenever the output carries the words of
  one (`syntax error`, `invalid syntax`, `unexpected token`, `parse error`,
  `cannot parse`, `unterminated`, `unexpected end of input`), even when
  `expect` matches. A check whose honest refusal uses those words cannot be
  scored as a catch by this version: report that as a limit of the runner.
- **Anchored once.** `replace` is literal text, not a pattern, and it occurs
  exactly once in the file. Take enough of the line to be unique and no more,
  so an unrelated edit nearby leaves it standing. `\n` carries it across lines.
- **Expected for its reason.** `expect` is a regular expression searched in
  everything the check printed, and it names what only this refusal prints: the
  file with the rule, the test's name, the validator's sentence. With no
  `expect`, `canfail` scores any failure at all as a catch, and `error`, `fail`
  and `.*` are the same thing in more letters. Leave out what moves: line
  numbers, timings, absolute paths, counts. It is case-sensitive, and `.` does
  not cross a line end. It must match nothing in the clean run's output, because
  a pattern a passing run satisfies names no reason.

A check's entry, with every key this skill writes:

```json
{
  "name": "Tests",
  "run": "pytest -q",
  "timeout": 120,
  "evidence": "\\d+ (passed|failed)",
  "breaks": [
    {
      "name": "The retry loop tries a fourth time, which the linter and the type check accept.",
      "kind": "wrong-answer",
      "file": "src/retry.py",
      "replace": "while attempts < 3:",
      "with": "while attempts <= 3:",
      "expect": "FAILED tests/test_retry\\.py::test_gives_up_after_three_tries"
    }
  ]
}
```

- `name` on the check and on the break is what a report files a verdict under.
  The CI action refuses a declaration where either is missing, or where one
  check names two breaks alike. A break's name is its own defect sentence.
- `run` is a string handed to `/bin/sh`, run from the repository root. `file` is
  a path from that root.
- `evidence` is a regular expression every run's output must match. An existing
  file may use its object forms (`expect`, `count` with `min`, `wrote`): leave
  them as they are.
- `kind` says what sort of defect the plant is, and `canfail` ignores it. One
  of: `wrong-answer`, the code runs and gives a plausible answer that is wrong;
  `missing-case`, an input or path it should handle is left unhandled or let
  through; `crash`, it stops or never starts; `security`, it exposes or lets in
  something it should not; `configuration`, a setting, workflow, rule file or
  record is wrong while the code is right; `dependency`, something it depends
  on is pulled in, pinned or resolved wrongly.

## 7. Run it and read the verdict

Write the check into a declaration of its own in the work directory, as
`{"checks": [ ... ]}`, and run it against the repository:

```sh
NO_COLOR=1 DATA/canfail-venv/bin/canfail WORK/tests.json --cwd ROOT --json > WORK/tests-report.json
```

`NO_COLOR=1` is there because the CI action sets it: patterns are matched
against plain text, and colour codes inside a word make a real catch miss its
`expect`.

A run costs the check once clean and once for each plant. When that is longer
than the shell tool allows, run it in the background and wait for it, because a
`canfail` that is killed can leave its plant in the file.

The exit status says one thing only: 2 means `canfail` could not run the
declaration, the reason is on standard error, and nothing was scored. 0 and 1
say nothing about any one plant, since `look` exits 0 beside `catches`, and
`blind` and `wrong-failure` share 1. The verdict is `outcomes[].verdict` in the
report, found by `check` and `break_name`, and `detail` is its reason.

| Verdict         | What happened                                                                                      | What to do                                                                                                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catches`       | The check failed and its output matched `expect`.                                                  | Keep the plant.                                                                                                                                                                                                                                                        |
| `blind`         | The check ran and passed with the plant in.                                                        | Doubt the plant first: does the check read that file, and is that rule on? A plant aimed at something the check never reads is your miss, so aim it again, once. If it was aimed right, this is the finding. Try one different plant for the same own defect and stop. |
| `wrong-failure` | The check failed for another reason: `expect` did not match, or the output read as a syntax error. | One repair. If the output shows the check refusing this defect in its own words, correct `expect` to those words. If it shows anything else, the plant hit something else, so rewrite the plant.                                                                       |
| `look`          | Nothing was settled, and only the sentence in `detail` says which of several things happened.      | One repair, chosen by the sentence, from the list below.                                                                                                                                                                                                               |

What a `look` says, and its one repair:

- the anchor matches 0 times, or more than once: correct `replace`;
- the file does not exist: correct `file`;
- no evidence it ran: correct `evidence` from the clean run's output, unless the
  command truly did nothing, which is a finding about the check;
- it was killed after so many seconds: raise `timeout`;
- it already fails on the clean tree, or could not be run: nothing to repair;
- the tree did not come back: stop, as step 1 says.

Those four verdicts are the whole vocabulary of 0.2.1. Any other word means this
skill is out of date: stop and report the word.

The report holds each verdict and its reason, and nothing the check printed.
When a verdict cannot be understood without that output, score the plant once
more from a declaration in the work directory whose `run` keeps a copy and
hands back the check's own exit status:

```sh
pytest -q > WORK/tests-output.log 2>&1; status=$?; cat WORK/tests-output.log; exit $status
```

That form is for a diagnosis only. The `run` that goes into `canfail.json` is
the check's command as CI runs it.

### Prove the aim

A plant that scored `catches` has shown its check can fail. It has not shown
that this check was needed for it. Step 6 says a plant gets through every check
that runs before this one, and only a run can show that. For each plant that
scored `catches`, write one more declaration in the work directory: each check
that runs before this one, with the same plant as its only break. Run it the
same way. Each of those checks must score `blind`, which here is the good
answer: the earlier check passed with the plant in.

- An earlier check that scores `catches` or `wrong-failure` owns this defect.
  The plant is not aimed. Rewrite it once, as step 6 says, and prove the aim
  again. If the second plant is refused earlier too, keep neither and say in
  the report which earlier check refuses this check's defect.
- Before you judge an earlier failure, read which test or rule failed. A
  project can test its own `canfail.json`, for example that every anchor still
  matches, and such a test fails on any plant that touches a declared anchor.
  A failure that is about the declaration, and not about the planted defect,
  leaves the plant aimed.
- Leave out an earlier check only when it cannot read the planted file, and
  name each one left out.

Run the same proof over the plants already declared when this run covers their
check. One that an earlier check refuses is a finding for the report, as step 5
says, and nothing in the file changes.

A repair that widens `expect` until something matches turns a wrong failure
into a false catch, and so does hunting for any edit that turns the check red: a
check that fails on some other defect has not been seen to catch its own. A
check that could not be made to fail on its own defect is **blind**. It goes in
the report by name, with every plant tried and the reason `canfail` gave for
each.

Done for a check when each of its plants has a verdict from a report, each
plant kept has every earlier check `blind` to it in a report, and no plant has
had more than its one repair.

## 8. Write canfail.json

Build the candidate in the work directory: a copy of the existing `canfail.json`
with its repaired anchors, or `{"checks": []}` where there was none, plus each
missing check with the plants that scored `catches` and no others. A check with
no caught plant is left out of the file and kept in the report, because
`canfail` scores a check with an empty `breaks` list as a `look` and the CI
action then fails on a verdict nobody declared. Match the existing file's layout
and write a new one with two-space indents.

Run the candidate once more, the same way: the whole file, or with an argument
naming checks, those checks' entries copied out of the finished candidate. That
report is the record. Every new plant must score `catches` in it. Take out one
that does not, say in the report that it did not hold, and run again. Then copy
the candidate over `canfail.json` with `cp`, so the file in the repository is
the file `canfail` scored and no hand copied it in between. When the candidate
is the existing file unchanged, the run in step 5 was this run and there is
nothing to copy.

If the project has a format check that covers `canfail.json`, run its formatter
on that one file afterwards. It is the only edit allowed after the last run.

## 9. Report

Show `git status --porcelain --untracked-files=all` once more. It names
`canfail.json` and nothing else.

Then a table with one row for every plant this run scored, the ones repaired,
replaced or taken out included, and every break that was already declared:

| Check | Plant | Verdict | Reason |
| ----- | ----- | ------- | ------ |

The reason of anything that is not `catches` is `canfail`'s `detail`, word for
word. Under the table, list:

- every check that is blind, by name;
- every check not run, and why: outside the argument, red on a clean tree, not
  runnable here, writes into the tree, or has an own defect no plant can reach;
- every declared check whose plants do not plant its own defect;
- every rule set that is not armed;
- every key owed on a new entry;
- the path of the last report.

Every `catches` in the table comes from that last report. A catch you are sure
of that `canfail` did not score in this run is left out.

Close by saying that `/seen-to-fail ci` adds the workflow that replays the file
every week.
