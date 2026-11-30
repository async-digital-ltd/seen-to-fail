# Seen to Fail plugin for Claude Code

An automatic check can be defective and show no sign. A check is a test, a lint
rule, a hook or a CI step. A check that does not fail does not show that it can
fail.

This plugin helps Claude Code show that each check can fail. Claude puts a small
defect in a file of your repository. This defect is a plant. Then the tool
`canfail` runs the check and removes the plant. If the check fails for the
correct cause, Claude records the plant in the file `canfail.json`.

The plugin has three parts:

- The skill `/seen-to-fail` finds the checks of a repository and writes a plant
  for each check.
- The same skill with the argument `ci` adds a GitHub Actions workflow. The
  workflow runs all the plants each week.
- A hook tells Claude to run a plant again when a change to a file makes this
  necessary.

The plugin uses [canfail](https://pypi.org/project/canfail/) and
[canfail-action](https://github.com/async-digital-ltd/canfail-action). The
plugin does not replace them. The [Seen to Fail](../README.md) project gives the
method.

## What you must have

- Claude Code.
- `python3`, minimum version 3.9.
- `git`.
- A connection to the internet when you use the skill.

## Install the plugin

1. Start Claude Code.
2. Add the marketplace:

   ```text
   /plugin marketplace add async-digital-ltd/seen-to-fail
   ```

3. Install the plugin:

   ```text
   /plugin install seen-to-fail@seen-to-fail
   ```

4. If Claude Code shows a list of the parts of the plugin, read the list.
5. Accept the installation.

## Use the skill

CAUTION: Use the skill only in a clean work tree. The skill changes files for a
short time. Only a clean work tree can show that the skill removed each plant.

### Find the checks and write the plants

1. Commit or stash all your changes.
2. Make sure that `git status` shows no changed files and no untracked files.
3. Type this command in Claude Code:

   ```text
   /seen-to-fail
   ```

   If a different command has this name, type `/seen-to-fail:seen-to-fail`.

4. Wait for the report. Claude runs each check two or more times, thus the skill
   can be slow.
5. Read the table in the report. The columns are "Check", "Plant", "Verdict" and
   "Reason".
6. Examine the changes to `canfail.json`.
7. Commit `canfail.json`.

The tool `canfail` gives one of four verdicts for each plant:

| Verdict         | Meaning                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------- |
| `catches`       | The check failed, and its output contained the text that the plant expects.                  |
| `blind`         | The check ran and did not fail. The check cannot find this defect.                           |
| `wrong-failure` | The check failed, but for a different cause.                                                 |
| `look`          | The run shows nothing about the check. For example, the check also failed without the plant. |

The skill writes a plant in `canfail.json` only when the verdict is `catches`.
The report gives each other verdict with the name of the check and the cause.

The skill does these operations on your computer:

- It makes a Python virtual environment in the data directory of the plugin.
  This directory is in `~/.claude/plugins/data/`.
- It downloads one requirements file from the canfail-action repository on
  GitHub, at a pinned commit.
- It installs `canfail`, `didrun` and `restore-verified` from PyPI in that
  environment. The requirements file gives the version and the hash of each
  package.
- It runs the commands of your checks.
- It changes one file of your repository for each plant, and then it removes
  the change.
- It writes `canfail.json` at the top of your repository.

### Add the workflow

1. Make sure that `canfail.json` is in your repository.
2. Type this command in Claude Code:

   ```text
   /seen-to-fail ci
   ```

3. Read the workflow file that Claude writes in `.github/workflows/`.
4. Commit the workflow file.
5. Push the commit.

The workflow runs one time each week. You can also start the workflow manually.
The workflow pins each action by its commit. The job can only read the
repository.

NOTE: A private repository uses the GitHub Actions minutes of your plan for
each run. A public repository on the standard GitHub runners uses none.

## Update the plugin

Claude Code does not automatically update a plugin from a marketplace that is
not from Anthropic. Do these steps to get a new version:

1. Update the marketplace in a terminal:

   ```sh
   claude plugin marketplace update seen-to-fail
   ```

2. Update the plugin:

   ```sh
   claude plugin update seen-to-fail@seen-to-fail
   ```

3. Start Claude Code again.

You can also set automatic updates to on for this marketplace. Type `/plugin` in
Claude Code and select the marketplace in the Marketplaces list.

## Remove the plugin

1. Remove the plugin in a terminal:

   ```sh
   claude plugin uninstall seen-to-fail@seen-to-fail
   ```

2. Remove the marketplace:

   ```sh
   claude plugin marketplace remove seen-to-fail
   ```

The `uninstall` command also deletes the data directory of the plugin. The file
`canfail.json` and the workflow file stay in your repository. They do not use
the plugin.

## What the hook does on your computer

Claude Code runs the hook after each change that Claude makes to a file. The
file `hooks/hooks.json` gives the command of the hook.

The hook does these operations:

- It runs `python3` with one script from the plugin, `hooks/plant_due.py`.
- It looks for `canfail.json` in the directory of the changed file. If the file
  is not there, it looks in each directory above. It reads only one
  `canfail.json`.
- It reads the file that Claude changed.
- It keeps one small state file for each session, in the directory `plant-due`
  in the data directory of the plugin. The state file records the messages
  that the hook sent.
- It deletes each of its state files 7 days after the last change to that file.
- It sends a message to Claude in the three conditions below.

The hook does not do these operations:

- It does not use the network.
- It does not stop a change to a file.
- It does not write in your repository.
- It does not run a check.

The hook sends a message to Claude in three conditions:

- Claude changed a file that contains the anchor of a plant, or a file that the
  command of the check names. The anchor is the text that the plant replaces.
  The message tells Claude to run the plant again.
- Claude changed a file, and the anchor of a plant is not in that file one time
  and one time only. A different message tells Claude to correct the anchor.
- Claude changed `canfail.json`, and `canfail` cannot read the new contents.
  The message gives the cause.

The hook sends each message only one time in a session. If an error occurs in
the hook, the hook stops and sends no message.

The hook does not use the `dependsOn` lists in `canfail.json`.

To stop the hook, disable the plugin in a terminal:

```sh
claude plugin disable seen-to-fail@seen-to-fail
```

## Licence

MIT. Refer to the file `LICENSE` at the top of the repository.
