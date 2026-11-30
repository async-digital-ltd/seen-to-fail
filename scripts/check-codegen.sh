#!/usr/bin/env bash
#
# Whether the generated types are current: regenerate them, compare them with
# what git holds, then put the generated folders back as git holds them.
#
# The comparison is against git's index, not against the last commit, so a
# query or schema edited and not regenerated fails here whether or not the edit
# was committed. That is what lets the replay plant this check in place (#236):
# `canfail` edits a query, runs this, and puts the query back.
#
# The put-back is what makes that work. `canfail` restores only the file it
# edited, and the replay refuses a run that leaves anything else changed, so a
# check that left the regenerated files on disk could not be replayed. Putting
# them back here, inside the check, means CI and the replay run the same
# command, `pnpm codegen:check`, and there is still one definition of the check.
#
# The cost falls on a contributor whose run fails: the regenerated output is
# put back with everything else, so the fix is still `pnpm codegen`, run on its
# own, which writes the files this compared and leaves them.
#
# The exit status is the comparison's, kept across the put-back. A generator
# that fails before comparing (a query naming a field the schema lacks) fails
# the check too, and its folders are put back the same way.
#
# The put-back runs from an EXIT trap, so a run stopped between the codegen and
# the put-back (a replay timeout, a CI cancel, Ctrl-C) still puts the folders
# back. Without it an interrupted run left them changed, and the next replay
# refused to run. A run stopped by SIGINT or SIGTERM exits 130 or 143, as it
# would have without the trap. The put-back touches only the two generated
# folders.
#
# The script moves to the repository root from its own location first, so a
# call from a subfolder works.

set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

generated=(
  packages/server/src/graphql/generated
  packages/web/src/graphql/generated
)

status=0

put_back() {
  if ! git checkout -- "${generated[@]}" || ! git clean -fdq -- "${generated[@]}"; then
    echo "The generated folders could not be put back as git holds them." >&2
    exit 1
  fi
  exit "$status"
}

trap put_back EXIT
trap 'status=130; exit' INT
trap 'status=143; exit' TERM

# No exit follows: the script ends here, and the EXIT trap puts the folders
# back and exits with the comparison's status.
pnpm codegen && git diff --exit-code -- "${generated[@]}" || status=$?
