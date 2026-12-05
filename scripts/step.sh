#!/usr/bin/env bash
# Shell for the workflows' run steps (defaults.run.shell): runs the step like GitHub's own bash shell
# (-e, pipefail), shows its output in the log as usual and keeps the end of a failed step's output in
# $RUNNER_TEMP/failed.log. engine/discord.mjs sends those lines (secrets replaced by ***) with the error note.
log="${RUNNER_TEMP:-/tmp}/step.log"
bash --noprofile --norc -eo pipefail "$1" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then tail -n 40 "$log" >> "${RUNNER_TEMP:-/tmp}/failed.log"; fi
exit "$status"
