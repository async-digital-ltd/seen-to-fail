"""Tests for plant_due.py, the hook beside this file.

Every case runs the hook the way Claude Code runs it: the command and the
arguments `hooks.json` registers, one PostToolUse payload on stdin, and nothing
judged but the exit code and what came out on stdout. A case builds its own
repository in a temporary directory, except the two at the foot of the file,
which read this repository's real `canfail.json`.

Run with `pnpm test:plugin`, or `python3 plugin/hooks/test_plant_due.py`.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

HOOKS = Path(__file__).resolve().parent
PLUGIN = HOOKS.parent
REPOSITORY = PLUGIN.parent

# The cap Claude Code puts on `additionalContext`.
CAP = 10000

CHECK = "Unit tests"
PLANT = "LIMIT is written as a string rather than a number."


def registered():
    """The one matcher and the one command hook registered for PostToolUse."""
    with open(HOOKS / "hooks.json", encoding="utf-8") as handle:
        (entry,) = json.load(handle)["hooks"]["PostToolUse"]
    (hook,) = entry["hooks"]
    return entry, hook


def command():
    """The registered command, as Claude Code would start it.

    `${CLAUDE_PLUGIN_ROOT}` becomes this plugin's directory. `python3` becomes
    the interpreter running these tests, so that running them under another
    Python tests the hook under that Python too.
    """
    _, hook = registered()
    program = sys.executable if hook["command"] == "python3" else hook["command"]
    return [program] + [
        argument.replace("${CLAUDE_PLUGIN_ROOT}", str(PLUGIN))
        for argument in hook["args"]
    ]


class HookCase(unittest.TestCase):
    def setUp(self):
        self.scratch = Path(tempfile.mkdtemp(prefix="plant-due-")).resolve()
        self.addCleanup(shutil.rmtree, self.scratch, ignore_errors=True)
        self.repo = self.scratch / "repo"
        self.repo.mkdir()
        self.data = self.scratch / "data"

    def write(self, relative, text, root=None):
        path = (root or self.repo) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def declare(self, checks, root=None):
        return self.write("canfail.json", json.dumps({"checks": checks}), root)

    def one_plant(self, source="LIMIT = 10\nprint(LIMIT)\n"):
        """A repository with one check and one plant, anchored in src/app.py.

        The keys canfail does not read are the ones this repository's own
        declaration carries, so every case also shows they are tolerated.
        """
        self.declare(
            [
                {
                    "name": CHECK,
                    "checkId": "ci-test",
                    "dependsOn": ["package.json", "src"],
                    "expected": "The tests fail.",
                    "run": "python3 -m unittest",
                    "timeout": 60,
                    "evidence": {"expect": "Ran [0-9]+ tests"},
                    "breaks": [
                        {
                            "name": PLANT,
                            "kind": "wrong-answer",
                            "file": "src/app.py",
                            "replace": "LIMIT = 10",
                            "with": 'LIMIT = "10"',
                            "expect": "TypeError",
                        }
                    ],
                }
            ]
        )
        return self.write("src/app.py", source)

    def payload(self, path, session="session-one", cwd=None):
        """A PostToolUse payload for Edit, with the fields Claude Code 2.1.332 sends."""
        return {
            "session_id": session,
            "transcript_path": str(self.scratch / "transcript.jsonl"),
            "cwd": str(cwd or self.repo),
            "permission_mode": "default",
            "hook_event_name": "PostToolUse",
            "tool_name": "Edit",
            "tool_input": {
                "file_path": str(path),
                "old_string": "before",
                "new_string": "after",
                "replace_all": False,
            },
            "tool_response": {"filePath": str(path), "userModified": False},
            "tool_use_id": "toolu_0123456789",
            "duration_ms": 4,
        }

    def run_hook(self, payload=None, stdin=None, environment=None):
        if stdin is None:
            stdin = json.dumps(payload).encode("utf-8")
        settings = dict(os.environ)
        settings["CLAUDE_PLUGIN_ROOT"] = str(PLUGIN)
        settings["CLAUDE_PLUGIN_DATA"] = str(self.data)
        for name, value in (environment or {}).items():
            if value is None:
                settings.pop(name, None)
            else:
                settings[name] = value
        # Run from somewhere that is not the repository, so that nothing is
        # found by accident of where the hook was started.
        return subprocess.run(
            command(),
            input=stdin,
            capture_output=True,
            env=settings,
            cwd=str(self.scratch),
            timeout=60,
            check=False,
        )

    def silent(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(result.stderr, b"")

    def said(self, result):
        """What the hook told the agent, after checking the envelope it came in."""
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, b"")
        self.assertNotEqual(result.stdout, b"", "the hook said nothing")
        answer = json.loads(result.stdout)
        self.assertEqual(list(answer), ["hookSpecificOutput"])
        output = answer["hookSpecificOutput"]
        self.assertEqual(sorted(output), ["additionalContext", "hookEventName"])
        self.assertEqual(output["hookEventName"], "PostToolUse")
        self.assertLessEqual(len(output["additionalContext"]), CAP)
        return output["additionalContext"]


class AnAnchoredFile(HookCase):
    def test_an_intact_anchor_makes_the_plant_due_a_rerun(self):
        path = self.one_plant()
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn(PLANT, text)
        self.assertIn(CHECK, text)
        self.assertIn("Due a re-run", text)
        self.assertIn("still occurs exactly once in src/app.py", text)
        self.assertIn(str(self.repo / "canfail.json"), text)
        self.assertNotIn("re-anchoring", text)

    def test_the_rerun_it_names_is_the_skill_and_not_a_bare_canfail(self):
        # Nothing puts canfail on the path. A message that says "run canfail"
        # sends the agent to an unpinned install, on a tree the edit has just
        # changed.
        path = self.one_plant()
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn("`/seen-to-fail`", text)
        self.assertIn("clean tree", text)
        self.assertNotIn("`canfail ", text)

    def test_a_missing_anchor_means_the_plant_needs_reanchoring(self):
        path = self.one_plant(source="LIMIT = 11\nprint(LIMIT)\n")
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn(PLANT, text)
        self.assertIn(CHECK, text)
        self.assertIn("Needs re-anchoring", text)
        self.assertIn("no longer occurs in src/app.py", text)
        self.assertNotIn("Due a re-run", text)

    def test_an_anchor_that_occurs_twice_means_the_plant_needs_reanchoring(self):
        path = self.one_plant(source="LIMIT = 10\nLIMIT = 10\n")
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn(PLANT, text)
        self.assertIn("Needs re-anchoring", text)
        self.assertIn("now occurs 2 times in src/app.py", text)
        self.assertNotIn("Due a re-run", text)

    def test_a_relative_path_is_resolved_against_the_payloads_cwd(self):
        self.one_plant()
        payload = self.payload("app.py", cwd=self.repo / "src")
        self.assertIn(PLANT, self.said(self.run_hook(payload)))

    def test_a_notebook_edit_names_its_file_as_notebook_path(self):
        self.declare(
            [
                {
                    "name": CHECK,
                    "run": "python3 -m unittest",
                    "breaks": [
                        {
                            "name": PLANT,
                            "file": "analysis.ipynb",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        }
                    ],
                }
            ]
        )
        path = self.write("analysis.ipynb", '{"cells": ["LIMIT = 10"]}')
        payload = self.payload(path)
        payload["tool_name"] = "NotebookEdit"
        payload["tool_input"] = {"notebook_path": str(path), "new_source": "x"}
        self.assertIn(PLANT, self.said(self.run_hook(payload)))

    def test_the_nearest_declaration_is_the_one_read(self):
        self.declare(
            [
                {
                    "name": "Outer check",
                    "run": "true",
                    "breaks": [
                        {
                            "name": "The outer plant.",
                            "file": "inner/src/app.py",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        }
                    ],
                }
            ]
        )
        self.declare(
            [
                {
                    "name": "Inner check",
                    "run": "true",
                    "breaks": [
                        {
                            "name": "The inner plant.",
                            "file": "src/app.py",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        }
                    ],
                }
            ],
            root=self.repo / "inner",
        )
        path = self.write("inner/src/app.py", "LIMIT = 10\n")
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn("The inner plant.", text)
        self.assertIn(str(self.repo / "inner" / "canfail.json"), text)
        self.assertNotIn("The outer plant.", text)

    def test_an_entry_that_is_not_a_plant_does_not_hide_the_one_that_is(self):
        self.one_plant()
        declaration = json.loads((self.repo / "canfail.json").read_text("utf-8"))
        declaration["checks"][0]["breaks"][:0] = ["a string", {"file": 7}, {}]
        declaration["checks"].insert(0, "not a check")
        declaration["checks"].insert(0, {"name": {"odd": 1}, "run": 3, "breaks": 4})
        self.write("canfail.json", json.dumps(declaration))
        text = self.said(self.run_hook(self.payload(self.repo / "src" / "app.py")))
        self.assertIn(PLANT, text)


class TheChecksOwnFile(HookCase):
    def declare_script_check(self, run):
        self.declare(
            [
                {
                    "name": "The server starts",
                    "run": run,
                    "breaks": [
                        {
                            "name": "The first plant.",
                            "file": "src/app.py",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        },
                        {
                            "name": "The second plant.",
                            "file": "src/other.py",
                            "replace": "PORT = 80",
                            "with": "PORT = 0",
                        },
                    ],
                },
                {
                    "name": "Lint",
                    "run": "pnpm lint",
                    "breaks": [
                        {
                            "name": "The plant of another check.",
                            "file": "src/app.py",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        }
                    ],
                },
            ]
        )
        self.write("src/app.py", "LIMIT = 10\n")
        self.write("src/other.py", "PORT = 80\n")
        return self.write("scripts/check-server-starts.sh", "exit 0\n")

    def test_an_edit_to_it_makes_every_plant_of_that_check_due(self):
        path = self.declare_script_check("pnpm build && bash scripts/check-server-starts.sh")
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn("The first plant.", text)
        self.assertIn("The second plant.", text)
        self.assertIn("The server starts", text)
        self.assertIn(
            "scripts/check-server-starts.sh is named in that check's `run` command",
            text,
        )
        self.assertNotIn("The plant of another check.", text)
        self.assertNotIn("re-anchoring", text)

    def test_a_run_written_as_a_list_is_read_the_same_way(self):
        path = self.declare_script_check(["bash", "scripts/check-server-starts.sh"])
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn("The first plant.", text)
        self.assertIn("The second plant.", text)
        self.assertNotIn("The plant of another check.", text)


class NothingToSay(HookCase):
    def test_an_edit_to_a_file_no_plant_names_is_silent(self):
        self.one_plant()
        path = self.write("docs/notes.md", "LIMIT = 10\n")
        self.silent(self.run_hook(self.payload(path)))

    def test_a_file_listed_only_under_depends_on_is_silent(self):
        self.one_plant()
        path = self.write("package.json", "{}\n")
        self.silent(self.run_hook(self.payload(path)))

    def test_a_file_with_no_declaration_above_it_is_silent(self):
        for directory in [self.scratch, *self.scratch.parents]:
            self.assertFalse(
                (directory / "canfail.json").exists(),
                "a canfail.json above the temporary directory defeats this case",
            )
        path = self.write("src/app.py", "LIMIT = 10\n")
        self.silent(self.run_hook(self.payload(path)))

    def test_input_that_is_not_a_payload_is_silent(self):
        self.one_plant()
        for stdin in [
            b"this is not JSON",
            b"",
            b"[]",
            b"{}",
            b'{"tool_input": "a string"}',
            b'{"tool_input": {"file_path": 7}}',
            b"\xff\xfe\x00",
        ]:
            with self.subTest(stdin=stdin):
                self.silent(self.run_hook(stdin=stdin))

    def test_a_file_that_does_not_exist_is_silent(self):
        self.one_plant()
        self.silent(self.run_hook(self.payload(self.repo / "src" / "gone.py")))

    def test_an_anchored_file_that_cannot_be_decoded_is_silent(self):
        path = self.one_plant()
        path.write_bytes(b"LIMIT = 10\n\xff\xfe\n")
        self.silent(self.run_hook(self.payload(path)))

    def test_a_declaration_that_does_not_parse_is_silent_for_another_file(self):
        path = self.one_plant()
        self.write("canfail.json", '{"checks": [')
        self.silent(self.run_hook(self.payload(path)))


class OncePerSession(HookCase):
    def test_the_same_edit_twice_in_one_session_speaks_once(self):
        path = self.one_plant()
        self.assertIn(PLANT, self.said(self.run_hook(self.payload(path))))
        self.silent(self.run_hook(self.payload(path)))

    def test_another_session_is_told_again(self):
        path = self.one_plant()
        self.said(self.run_hook(self.payload(path)))
        text = self.said(self.run_hook(self.payload(path, session="session-two")))
        self.assertIn(PLANT, text)

    def test_a_plant_that_changes_state_is_mentioned_again(self):
        path = self.one_plant()
        self.assertIn("Due a re-run", self.said(self.run_hook(self.payload(path))))
        path.write_text("LIMIT = 11\n", encoding="utf-8")
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn("Needs re-anchoring", text)
        self.silent(self.run_hook(self.payload(path)))
        path.write_text("LIMIT = 10\n", encoding="utf-8")
        self.assertIn("Due a re-run", self.said(self.run_hook(self.payload(path))))

    def test_a_payload_with_no_session_is_told_every_time(self):
        path = self.one_plant()
        payload = self.payload(path)
        del payload["session_id"]
        self.assertIn(PLANT, self.said(self.run_hook(payload)))
        self.assertIn(PLANT, self.said(self.run_hook(payload)))

    def test_memory_that_cannot_be_written_does_not_stop_the_message(self):
        path = self.one_plant()
        self.data.write_text("a file where the directory should be", "utf-8")
        self.assertIn(PLANT, self.said(self.run_hook(self.payload(path))))
        self.assertIn(PLANT, self.said(self.run_hook(self.payload(path))))

    def test_memory_that_cannot_be_read_does_not_stop_the_message(self):
        path = self.one_plant()
        self.said(self.run_hook(self.payload(path)))
        (memory,) = (self.data / "plant-due").glob("*.json")
        memory.write_text("{ not JSON", encoding="utf-8")
        self.assertIn(PLANT, self.said(self.run_hook(self.payload(path))))

    def test_memory_goes_to_the_temporary_directory_without_plugin_data(self):
        path = self.one_plant()
        temporary = self.scratch / "temporary"
        temporary.mkdir()
        environment = {"CLAUDE_PLUGIN_DATA": None, "TMPDIR": str(temporary)}
        self.said(self.run_hook(self.payload(path), environment=environment))
        self.assertEqual(len(list(temporary.glob("seen-to-fail-plant-due-*/*.json"))), 1)
        self.assertFalse(self.data.exists())
        self.silent(self.run_hook(self.payload(path), environment=environment))

    def test_memory_of_old_sessions_is_removed(self):
        path = self.one_plant()
        directory = self.data / "plant-due"
        directory.mkdir(parents=True)
        month_ago = time.time() - 30 * 86400
        old, recent, other = (
            directory / "old.json",
            directory / "recent.json",
            directory / "old.txt",
        )
        for file in (old, recent, other):
            file.write_text("{}", encoding="utf-8")
        os.utime(old, (month_ago, month_ago))
        os.utime(other, (month_ago, month_ago))
        self.said(self.run_hook(self.payload(path)))
        self.assertFalse(old.exists())
        self.assertTrue(recent.exists())
        self.assertTrue(other.exists())


class ManyPlants(HookCase):
    def test_a_long_list_is_cut_short_and_says_how_many_it_left_out(self):
        total = 150
        names = ["Plant {:03d}: {}".format(index, "x" * 150) for index in range(total)]
        self.declare(
            [
                {
                    "name": CHECK,
                    "run": "python3 -m unittest",
                    "breaks": [
                        {
                            "name": name,
                            "file": "src/app.py",
                            "replace": "LIMIT = 10",
                            "with": "LIMIT = 0",
                        }
                        for name in names
                    ],
                }
            ]
        )
        path = self.write("src/app.py", "LIMIT = 10\n")

        first = self.said(self.run_hook(self.payload(path)))
        listed = [name for name in names if name in first]
        self.assertGreater(len(listed), 10)
        self.assertLess(len(listed), total)
        self.assertIn("\n+ {} more\n".format(total - len(listed)), first)
        self.assertIn("{} plants".format(total), first)

        # What was left out for room was not remembered as said, so the next
        # edit lists plants the first message did not.
        second = self.said(self.run_hook(self.payload(path)))
        again = [name for name in names if name in second]
        self.assertGreater(len(again), 10)
        self.assertEqual(set(listed) & set(again), set())


class TheDeclarationItself(HookCase):
    def test_an_edit_that_canfail_would_still_load_is_silent(self):
        self.one_plant()
        self.silent(self.run_hook(self.payload(self.repo / "canfail.json")))

    def test_an_edit_that_no_longer_parses_is_reported_once(self):
        self.one_plant()
        path = self.write("canfail.json", '{"checks": [')
        text = self.said(self.run_hook(self.payload(path)))
        self.assertIn(str(path), text)
        self.assertIn("no longer parses as JSON", text)
        self.silent(self.run_hook(self.payload(path)))

    def test_a_declaration_mended_and_broken_again_is_reported_again(self):
        self.one_plant()
        mended = (self.repo / "canfail.json").read_text("utf-8")
        path = self.write("canfail.json", '{"checks": [')
        self.said(self.run_hook(self.payload(path)))
        self.write("canfail.json", mended)
        self.silent(self.run_hook(self.payload(path)))
        self.write("canfail.json", '{"checks": [')
        self.assertIn("no longer parses", self.said(self.run_hook(self.payload(path))))

    def test_an_edit_canfail_would_refuse_is_reported(self):
        refused = {
            "it has no `checks` list": {"check": []},
            "every check needs a `run`": {"checks": [{"name": CHECK}]},
            "every break needs `with`": {
                "checks": [
                    {"run": "true", "breaks": [{"file": "a", "replace": "b"}]}
                ]
            },
        }
        for reason, declaration in refused.items():
            with self.subTest(reason=reason):
                path = self.write("canfail.json", json.dumps(declaration))
                text = self.said(self.run_hook(self.payload(path)))
                self.assertIn("canfail will refuse", text)
                self.assertIn(reason, text)


class TheRegistration(unittest.TestCase):
    def test_it_is_a_python3_command_for_the_tools_that_edit_files(self):
        entry, hook = registered()
        tools = set(entry["matcher"].split("|"))
        self.assertLessEqual({"Edit", "Write", "NotebookEdit"}, tools)
        self.assertLessEqual(tools, {"Edit", "Write", "MultiEdit", "NotebookEdit"})
        self.assertEqual(hook["type"], "command")
        self.assertEqual(hook["command"], "python3")
        self.assertLessEqual(hook["timeout"], 10)

    def test_the_script_it_names_is_the_one_beside_it(self):
        self.assertEqual(command()[-1], str(HOOKS / "plant_due.py"))
        self.assertTrue((HOOKS / "plant_due.py").is_file())


class ThisRepository(HookCase):
    """The repository's own declaration, read as it stands and never written."""

    def test_an_edit_to_an_anchored_file_names_the_type_check_plant(self):
        self.assertTrue((REPOSITORY / "canfail.json").is_file())
        payload = self.payload(
            REPOSITORY / "packages" / "filter" / "src" / "types.ts", cwd=REPOSITORY
        )
        text = self.said(self.run_hook(payload))
        self.assertIn("STATUSES loses its as const, so Status widens to string.", text)
        self.assertIn('(check "Type check")', text)
        self.assertIn("packages/filter/src/types.ts", text)

    def test_an_edit_to_a_file_no_plant_names_is_silent(self):
        self.assertTrue((REPOSITORY / "docs" / "stack.md").is_file())
        payload = self.payload(REPOSITORY / "docs" / "stack.md", cwd=REPOSITORY)
        self.silent(self.run_hook(payload))


if __name__ == "__main__":
    unittest.main()
