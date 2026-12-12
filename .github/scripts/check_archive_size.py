"""Refuse a tree whose GitHub archive is too large for the Claude plugin directory.

The directory stops reading a repository when GitHub's zip archive of it reaches
50 MiB (https://claude.com/docs/plugins/pre-submission-checklist), and then the
plugin listing gets no new version. The committed viewer builds are most of the
archive, so the release job measures the tree it is about to commit, before the
tag exists. `git archive` with GitHub's prefix gives the byte count GitHub serves.

Usage: python check_archive_size.py [TREE_ISH] [--max-bytes N]
"""

import argparse
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MIB = 1024 * 1024
DIRECTORY_STOP_BYTES = 50 * MIB
ROOM_BYTES = MIB // 2
MAX_BYTES = DIRECTORY_STOP_BYTES - ROOM_BYTES
ARCHIVE_PREFIX = "visivo-io-visivo-0000000/"


def archive_bytes(tree_ish="HEAD", repo=REPO):
    archive = subprocess.run(
        ["git", "archive", "--format=zip", f"--prefix={ARCHIVE_PREFIX}", tree_ish],
        cwd=repo,
        capture_output=True,
        check=True,
    )
    return len(archive.stdout)


def problem(size, max_bytes=MAX_BYTES):
    if size < max_bytes:
        return None
    return (
        f"GitHub's archive of this tree is {size / MIB:.2f} MiB, over the limit of "
        f"{max_bytes / MIB:.2f} MiB. The Claude plugin directory stops reading the "
        f"repository at {DIRECTORY_STOP_BYTES // MIB} MiB, and then the plugin listing "
        "gets no new version. Remove large tracked files before this limit."
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("tree_ish", nargs="?", default="HEAD")
    parser.add_argument("--max-bytes", type=int, default=MAX_BYTES)
    args = parser.parse_args(argv)
    size = archive_bytes(args.tree_ish)
    found = problem(size, args.max_bytes)
    if found:
        print(f"::error::{found}")
        return 1
    print(f"archive of {args.tree_ish}: {size} B = {size / MIB:.2f} MiB (limit {args.max_bytes} B)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
