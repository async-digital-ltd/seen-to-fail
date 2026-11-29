"""Tell the agent when an edit makes a canfail plant due a re-run.

A PostToolUse hook for Claude Code's file-editing tools, registered by the
`hooks.json` beside this file.

A repository that uses canfail keeps a declaration, `canfail.json`. For each
check it lists the planted defects ("plants"; canfail calls them breaks) the
check has to catch. A plant is an edit to one file: canfail finds the break's
`replace` text in the break's `file`, swaps in its `with` text, runs the check
and puts the file back. It applies a plant only when `replace` occurs in the
file exactly once. What canfail does is described here as canfail 0.2.1 does it.

So an edit can leave a plant stale in three ways, and this hook says which:

  - The edit is to the file a plant is anchored in, and the anchor still occurs
    exactly once. The plant still applies, to code that has changed, so it is
    due a re-run.
  - The edit is to that file, and the anchor now occurs zero times or more than
    once. canfail can no longer apply the plant. It reports that as `look`,
    which does not fail its run, so the plant stops proving anything until it
    is re-anchored. This is the message worth having.
  - The edit is to a file the check's own `run` command names, such as
    `bash scripts/check.sh`. The check itself changed, so every plant declared
    for it is due a re-run.

An edit to `canfail.json` itself is quiet while canfail would still load the
file, and speaks when it would not.

What it reads: the hook's JSON on stdin, the nearest `canfail.json` at or above
the edited file, and the edited file. Nothing else, and never the network.

What it writes: one JSON object on stdout when it has something to say, and one
small file per session that remembers what it has already said, under
`CLAUDE_PLUGIN_DATA` (under the system temporary directory when that is unset).

It fails open. Input it cannot read, no declaration, a file it cannot decode,
any error at all: it exits 0 and prints nothing, because a hook that can stop
or slow an edit is worse than no hook.

Limits, each of them deliberate:

  - It does not read `dependsOn`. That key is not canfail's. A project may add
    it beside a check to list everything the check reads, and such a list
    names whole directories and files like `package.json`, so nearly every
    edit touches nearly every check. A hook that fired on it would fire on
    almost every edit and be ignored. Only a plant's own file and the files
    named in `run` count here.
  - "The check itself" is a file named in `run`. A check written as
    `pnpm lint` names no file, so an edit to the lint configuration or to the
    script in `package.json` says nothing.
  - A break's `file` is read relative to the directory holding the
    declaration. canfail 0.2.1 reads it relative to `--cwd`, or to the
    directory it is run from when `--cwd` is not given. The two agree when
    canfail is run from beside its declaration, which is the usual layout.
  - Only the nearest declaration is read, not every one above the edited file.
  - A plant is mentioned once per session in each state. After a re-run the
    hook does not know the plant is settled, so a later edit that leaves the
    anchor as it was says nothing more in that session.

Written for Python 3.9 and later, standard library only, like canfail itself.
"""

import hashlib
import json
import os
import shlex
import sys
import tempfile
import time

DECLARATION = "canfail.json"

# Claude Code caps `additionalContext` at 10,000 characters and replaces
# anything longer with a preview and a file path. The message stays well
# under, and says how many plants it left out.
BUDGET = 9000

# A plant's name is a sentence somebody wrote. Clipped so that one very long
# name cannot use the whole budget.
NAME_LIMIT = 240

# Session files older than this are removed when a new one is written.
KEEP_DAYS = 7


def edited_file(payload):
    """The file the tool wrote, as a real absolute path, or None."""
    tool_input = payload.get("tool_input")
    if not isinstance(tool_input, dict):
        return None
    path = tool_input.get("file_path") or tool_input.get("notebook_path")
    if not isinstance(path, str) or not path:
        return None
    if not os.path.isabs(path):
        cwd = payload.get("cwd")
        path = os.path.join(cwd if isinstance(cwd, str) and cwd else os.getcwd(), path)
    return os.path.realpath(path)


def nearest_declaration(directory):
    """The first `canfail.json` at or above `directory`, or None."""
    while True:
        candidate = os.path.join(directory, DECLARATION)
        if os.path.isfile(candidate):
            return candidate
        parent = os.path.dirname(directory)
        if parent == directory:
            return None
        directory = parent


def refusal(config):
    """Why canfail would refuse this declaration, or None when it would load.

    The same three rules as `load_config` in canfail 0.2.1, in its words. A
    declaration that breaks one makes canfail exit 2 before it runs anything.
    """
    if not isinstance(config, dict) or not isinstance(config.get("checks"), list):
        return "it has no `checks` list"
    for check in config["checks"]:
        if not isinstance(check, dict) or "run" not in check:
            return "every check needs a `run`"
        breaks = check.get("breaks", [])
        if not isinstance(breaks, list):
            return "a check's `breaks` must be a list"
        for planted in breaks:
            for key in ("file", "replace", "with"):
                if not isinstance(planted, dict) or key not in planted:
                    return "every break needs `{}`".format(key)
    return None


def run_words(run):
    """The words of a check's `run`, which canfail takes as a string or a list."""
    if isinstance(run, list):
        words = [word for word in run if isinstance(word, str)]
    elif isinstance(run, str):
        try:
            lexer = shlex.shlex(run, posix=True, punctuation_chars=True)
            lexer.whitespace_split = True
            words = list(lexer)
        except ValueError:
            words = run.split()
    else:
        return []
    # `--config=scripts/check.json` names a file after the equals sign.
    return words + [word.split("=", 1)[1] for word in words if "=" in word]


def is_edited(candidate, edited):
    """Whether `candidate` is the edited file, whatever path either came by."""
    try:
        return os.path.samestat(os.stat(candidate), edited)
    except (OSError, ValueError):
        return False


def clip(text):
    text = " ".join(str(text).split())
    return text if len(text) <= NAME_LIMIT else text[: NAME_LIMIT - 3] + "..."


def slot(*parts):
    joined = "\0".join(str(part) for part in parts).encode("utf-8", "replace")
    return hashlib.sha256(joined).hexdigest()[:24]


def notices(path, declaration, config):
    """What this edit means for each plant: a list of (rank, key, state, line).

    `key` and `state` are what the session file remembers. `rank` puts the
    plants that need re-anchoring first.
    """
    base = os.path.dirname(declaration)
    shown = os.path.relpath(path, base)
    edited = os.stat(path)
    text = None
    found = []
    checks = config.get("checks") if isinstance(config, dict) else None
    for check in checks if isinstance(checks, list) else []:
        if not isinstance(check, dict):
            continue
        breaks = check.get("breaks")
        if not isinstance(breaks, list):
            continue
        check_name = check.get("name") or str(check.get("run"))
        # Not `dependsOn`: see "Limits" at the top of this file.
        runs_it = any(
            is_edited(os.path.join(base, word), edited)
            for word in run_words(check.get("run"))
        )
        for planted in breaks:
            if not isinstance(planted, dict):
                continue
            file, anchor = planted.get("file"), planted.get("replace")
            name = planted.get("name") or "{}:{}".format(file, str(anchor)[:24])
            label = '"{}" (check "{}")'.format(clip(name), clip(check_name))
            anchored = (
                isinstance(file, str)
                and isinstance(anchor, str)
                and is_edited(os.path.join(base, file), edited)
            )
            if anchored:
                if text is None:
                    # As canfail reads it, so the count is the one it would get.
                    with open(path, encoding="utf-8", newline="") as handle:
                        text = handle.read()
                hits = text.count(anchor)
                key = slot(declaration, check_name, name, "anchor", shown)
                if hits == 1:
                    line = (
                        "- Due a re-run: {}. Its anchor still occurs exactly once "
                        "in {}, which this edit changed."
                    ).format(label, shown)
                    found.append((1, key, "1", line))
                elif hits == 0:
                    line = (
                        "- Needs re-anchoring: {}. Its anchor no longer occurs in {}."
                    ).format(label, shown)
                    found.append((0, key, "0", line))
                else:
                    line = (
                        "- Needs re-anchoring: {}. Its anchor now occurs {} times in {}."
                    ).format(label, hits, shown)
                    found.append((0, key, "many", line))
            elif runs_it:
                key = slot(declaration, check_name, name, "run", shown)
                line = (
                    "- Due a re-run: {}. {} is named in that check's `run` "
                    "command, so the check itself changed."
                ).format(label, shown)
                found.append((2, key, "due", line))
    return sorted(found, key=lambda notice: notice[0])


def plants_message(path, declaration, fresh):
    """The text for the agent, and how many of `fresh` it had room to list."""
    base = os.path.dirname(declaration)
    count = len(fresh)
    header = (
        "seen-to-fail: after this edit to {}, {} declared in {} {} attention."
    ).format(
        os.path.relpath(path, base),
        "1 plant" if count == 1 else "{} plants".format(count),
        declaration,
        "needs" if count == 1 else "need",
    )
    footer = []
    if any(rank == 0 for rank, _, _, _ in fresh):
        footer.append(
            "A plant that needs re-anchoring cannot be applied. canfail applies a "
            "break only when its `replace` text occurs exactly once in its `file`, "
            "and reports anything else as `look`, which does not fail its run. "
            "Change that break's `replace`, and its `with` to match, until it "
            "does. Then re-run it."
        )
    # The re-run is the skill's, not a bare `canfail`: nothing puts canfail on
    # the path, and an agent told to run it reaches for an unpinned install.
    # The edit that caused this notice has also left the tree changed, and a
    # plant can only be scored against a clean one.
    footer.append(
        "To re-run: commit or set this change aside first, because a plant is "
        "only scored against a clean tree. Then run `/seen-to-fail` with the "
        "check's name, which replays that check's plants with the pinned "
        "canfail. The declaration is {} and its paths are read from {}.".format(
            DECLARATION, base
        )
    )

    def assemble(listed):
        hidden = len(fresh) - listed
        lines = [header] + [notice[3] for notice in fresh[:listed]]
        if hidden:
            lines.append("+ {} more".format(hidden))
        return "\n".join(lines + [""] + footer)

    listed = 0
    while listed < len(fresh) and len(assemble(listed + 1)) <= BUDGET:
        listed += 1
    return assemble(listed)[:BUDGET], listed


def declaration_message(path):
    """What to say about an edit to the declaration itself: (state, text)."""
    try:
        with open(path, encoding="utf-8") as handle:
            config = json.load(handle)
    except ValueError as error:
        reason = "it no longer parses as JSON ({})".format(error)
    else:
        reason = refusal(config)
    if reason is None:
        return "loads", None
    text = (
        "seen-to-fail: canfail will refuse {}: {}. It exits 2 before it runs "
        "anything, so no plant this file declares can be replayed until that is "
        "fixed."
    ).format(path, clip(reason))
    return slot(reason), text


def state_directory():
    root = os.environ.get("CLAUDE_PLUGIN_DATA")
    if root:
        return os.path.join(root, "plant-due")
    user = os.getuid() if hasattr(os, "getuid") else "user"
    return os.path.join(
        tempfile.gettempdir(), "seen-to-fail-plant-due-{}".format(user)
    )


def state_file(payload):
    """Where this session's memory lives, or None when it has no session id."""
    session = payload.get("session_id")
    if not isinstance(session, str) or not session:
        return None
    return os.path.join(state_directory(), slot(session) + ".json")


def remembered(path):
    """What this session has been told. Empty when that cannot be read."""
    if path is None:
        return {}
    try:
        with open(path, encoding="utf-8") as handle:
            state = json.load(handle)
    except (OSError, ValueError):
        return {}
    return state if isinstance(state, dict) else {}


def remember(path, state):
    """Write the session's memory. A failure costs a repeated message, no more."""
    if path is None:
        return
    try:
        directory = os.path.dirname(path)
        os.makedirs(directory, mode=0o700, exist_ok=True)
        descriptor, scratch = tempfile.mkstemp(dir=directory, suffix=".json")
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(state, handle)
        os.replace(scratch, path)
        stale = time.time() - KEEP_DAYS * 86400
        for name in os.listdir(directory):
            old = os.path.join(directory, name)
            if name.endswith(".json") and os.path.getmtime(old) < stale:
                os.remove(old)
    except OSError:
        pass


def main():
    payload = json.loads(sys.stdin.buffer.read())
    if not isinstance(payload, dict):
        return
    path = edited_file(payload)
    if path is None:
        return

    # Everything the edit could mean is worked out before the session file is
    # opened, so an edit that means nothing costs no more than finding that out.
    found = None
    if os.path.basename(path) == DECLARATION:
        now, text = declaration_message(path)
    else:
        declaration = nearest_declaration(os.path.dirname(path))
        if declaration is None:
            return
        with open(declaration, encoding="utf-8") as handle:
            config = json.load(handle)
        found = notices(path, declaration, config)
        if not found:
            return

    memory = state_file(payload)
    state = remembered(memory)
    if found is None:
        key = slot(path, "declaration")
        if state.get(key, "loads") == now:
            return
        state[key] = now
    else:
        fresh = [notice for notice in found if state.get(notice[1]) != notice[2]]
        if not fresh:
            return
        text, listed = plants_message(path, declaration, fresh)
        # Only what was listed is remembered, so a plant left out for room is
        # listed by the next edit to this file.
        for _, key, now, _ in fresh[:listed]:
            state[key] = now

    if text is not None:
        answer = {
            "hookSpecificOutput": {
                "hookEventName": "PostToolUse",
                "additionalContext": text,
            }
        }
        sys.stdout.write(json.dumps(answer) + "\n")
        sys.stdout.flush()
    remember(memory, state)


if __name__ == "__main__":
    try:
        main()
    except Exception:  # Fail open: see the top of this file.
        pass
    sys.exit(0)
