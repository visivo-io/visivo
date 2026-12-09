"""The rules Anthropic's plugin directory checks before it lists the plugin.

The source is https://claude.com/docs/plugins/pre-submission-checklist. Some
rules read the whole repository, not only claude-plugin/, so a change that does
not touch the plugin can stop the directory from reading it.
"""

import json
import re
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
PLUGIN = REPO / "claude-plugin"
MANIFEST = json.loads((PLUGIN / ".claude-plugin" / "plugin.json").read_text())
README = (PLUGIN / "README.md").read_text()

MIB = 1024 * 1024
ARCHIVE_STOP_BYTES = 50 * MIB
ARCHIVE_ROOM_BYTES = MIB // 2
UNPACKED_STOP_BYTES = 256 * MIB
ENTRY_STOP = 10_000
PLUGIN_FILE_STOP = 512
TEXT_FILE_HOLD_BYTES = 256 * 1024
ICON_SIDES = range(512, 2049)
ICON_STOP_BYTES = 2 * 1000 * 1000
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
SYSTEM_FILES = {".DS_Store", "Thumbs.db", "desktop.ini", "__MACOSX"}
WINDOWS_DEVICE = re.compile(r"^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$", re.I)
REWRITING_ATTRIBUTE = re.compile(r"\b(export-ignore|export-subst|filter\s*=)")


def _git(*args):
    if not shutil.which("git") or not (REPO / ".git").exists():
        pytest.skip("not a git checkout")
    return subprocess.run(["git", *args], cwd=REPO, capture_output=True, check=True).stdout


def _tracked():
    return [name for name in _git("ls-files", "-z").decode().split("\0") if name]


def _entries(files):
    return {
        "/".join(parts[:end])
        for parts in (f.split("/") for f in files)
        for end in range(1, len(parts) + 1)
    }


def _plugin_files():
    return [REPO / name for name in _tracked() if name.startswith(PLUGIN.name + "/")]


def _readme_words():
    return re.sub(r"```.*?```", " ", README, flags=re.S).split()


def test_manifest_names_the_license_of_the_repository():
    repository_license = (REPO / "license.txt").read_text()

    assert "GNU GENERAL PUBLIC LICENSE" in repository_license
    assert "Version 3, 29 June 2007" in repository_license
    assert MANIFEST["license"] == "GPL-3.0-only"
    assert (PLUGIN / "LICENSE").read_text() == repository_license


def test_manifest_icon_is_a_square_opaque_png_the_directory_accepts():
    icon = (PLUGIN / MANIFEST["icon"]).resolve()
    data = icon.read_bytes()
    width, height, _depth, color_type = struct.unpack(">IIBB", data[16:26])

    assert icon.is_relative_to(PLUGIN.resolve())
    assert icon == (PLUGIN / ".claude-plugin" / "icon.png").resolve()
    assert data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR"
    assert width == height and width in ICON_SIDES
    assert color_type == 2, "the icon has an alpha channel or a palette"
    assert len(data) < ICON_STOP_BYTES


def test_readme_is_long_enough_and_gives_three_example_prompts():
    section = README.split("## Example prompts", 1)[1].split("\n## ", 1)[0]

    assert len(_readme_words()) >= 40
    assert len(re.findall(r'^- "', section, flags=re.M)) >= 3


def test_readme_does_not_name_a_bundled_image_in_code():
    images = [path.name for path in _plugin_files() if path.suffix.lower() in IMAGE_SUFFIXES]
    code = " ".join(re.findall(r"```.*?```|`[^`\n]+`", README, flags=re.S))

    assert images
    assert not [name for name in images if name in code]


def test_readme_links_the_pages_the_manifest_lists():
    for key in ("documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl"):
        assert f"({MANIFEST[key]})" in README, key


def test_plugin_folder_holds_only_files_the_directory_inspects():
    files = _plugin_files()

    assert len(files) <= PLUGIN_FILE_STOP
    for path in files:
        assert not path.is_symlink(), path
        assert not SYSTEM_FILES & set(path.relative_to(PLUGIN).parts), path
        if path.suffix.lower() in IMAGE_SUFFIXES:
            continue
        assert path.stat().st_size < TEXT_FILE_HOLD_BYTES, path
        path.read_text(encoding="utf-8")


def test_no_gitattributes_file_changes_what_github_archives():
    for name in _tracked():
        if name.rsplit("/", 1)[-1] == ".gitattributes":
            assert not REWRITING_ATTRIBUTE.search((REPO / name).read_text()), name


def test_each_tracked_name_is_valid_on_windows_and_macos():
    entries = _entries(_tracked())
    names = {entry.rsplit("/", 1)[-1] for entry in entries}
    lowered = {}
    for entry in entries:
        lowered.setdefault(entry.lower(), []).append(entry)

    assert not [n for n in names if ":" in n or n.endswith((".", " ")) or WINDOWS_DEVICE.match(n)]
    assert not [same for same in lowered.values() if len(same) > 1]
    assert re.fullmatch(r"[A-Za-z0-9._-]+", PLUGIN.name)


def test_repository_stays_under_the_size_at_which_the_directory_stops():
    sizes = [
        int(line.split()[3]) for line in _git("ls-tree", "-r", "-l", "HEAD").decode().splitlines()
    ]
    files = _git("ls-tree", "-r", "--name-only", "-z", "HEAD").decode().split("\0")
    archive = len(_git("archive", "--format=zip", "--prefix=visivo-io-visivo-0000000/", "HEAD"))

    assert len(_entries([f for f in files if f])) < ENTRY_STOP
    assert sum(sizes) < UNPACKED_STOP_BYTES
    assert archive < ARCHIVE_STOP_BYTES - ARCHIVE_ROOM_BYTES, (
        f"GitHub's archive of this commit is {archive / MIB:.2f} MiB. The plugin directory "
        f"stops reading the repository at {ARCHIVE_STOP_BYTES // MIB} MiB, and then the "
        "listing gets no new version. Remove large tracked files before this limit."
    )
