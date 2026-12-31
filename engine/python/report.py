"""Where the detailed check report goes (same rules as engine/report.mjs).

The GitHub Actions log is public once the repository is public, so it only gets short, anonymous lines.
The detailed report (titles, profiles, suggestions) is appended to ENGINE_REPORT_FILE and sent to Discord
at the end of the run. Without that variable (local run) it is printed.
"""
import json
import os
from pathlib import Path


def write_report(text, env=None):
    env = os.environ if env is None else env
    file = env.get("ENGINE_REPORT_FILE")
    if not file:
        print(text)
        return
    Path(file).parent.mkdir(parents=True, exist_ok=True)
    with open(file, "a", encoding="utf-8") as f:
        f.write(text if text.endswith("\n") else text + "\n")


def public_log(text):
    """Only for lines without personal data (counts, step names). Everything else: write_report."""
    print(text, flush=True)


def write_facts(facts, env=None):
    """Errors and numbers for the summary on top of the report (engine/overview.mjs): one JSON object per line"""
    env = os.environ if env is None else env
    file = env.get("ENGINE_REPORT_FILE")
    if file:
        Path(file).parent.mkdir(parents=True, exist_ok=True)
        with open(f"{file}.facts", "a", encoding="utf-8") as f:
            f.write(json.dumps(facts, ensure_ascii=False) + "\n")
