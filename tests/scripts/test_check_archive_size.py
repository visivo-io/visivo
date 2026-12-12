import importlib.util
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / ".github" / "scripts" / "check_archive_size.py"

spec = importlib.util.spec_from_file_location("check_archive_size", SCRIPT)
check_archive_size = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_archive_size)

MIB = 1024 * 1024


def _repository(path, files):
    if not shutil.which("git"):
        pytest.skip("git is not installed")
    for name, content in files.items():
        (path / name).write_bytes(content)
    for command in (
        ["init", "-q"],
        ["add", "-A"],
        ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "files"],
    ):
        subprocess.run(["git", *command], cwd=path, check=True)
    return path


def test_limit_leaves_half_a_mebibyte_before_the_directory_stops():
    assert check_archive_size.DIRECTORY_STOP_BYTES == 50 * MIB
    assert check_archive_size.MAX_BYTES == 50 * MIB - MIB // 2


def test_size_under_the_limit_is_not_a_problem():
    assert check_archive_size.problem(check_archive_size.MAX_BYTES - 1) is None


def test_size_at_the_limit_is_a_problem_that_names_both_sizes():
    found = check_archive_size.problem(check_archive_size.MAX_BYTES)

    assert "49.50 MiB" in found
    assert "stops reading the repository at 50 MiB" in found


def test_archive_bytes_measures_the_zip_of_a_commit_and_of_a_staged_tree(tmp_path):
    repo = _repository(tmp_path, {"small.txt": b"x"})
    committed = check_archive_size.archive_bytes("HEAD", repo=repo)

    (repo / "large.bin").write_bytes(bytes(range(256)) * 400)
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    tree = subprocess.run(
        ["git", "write-tree"], cwd=repo, check=True, capture_output=True, text=True
    ).stdout.strip()

    assert committed > len(check_archive_size.ARCHIVE_PREFIX)
    assert check_archive_size.archive_bytes(tree, repo=repo) > committed
    assert check_archive_size.archive_bytes("HEAD", repo=repo) == committed


def test_main_passes_and_prints_the_size(monkeypatch, capsys):
    monkeypatch.setattr(check_archive_size, "archive_bytes", lambda tree_ish: 3 * MIB)

    assert check_archive_size.main(["abc123"]) == 0
    assert "archive of abc123: 3145728 B = 3.00 MiB" in capsys.readouterr().out


def test_main_fails_with_an_error_annotation_over_the_limit(monkeypatch, capsys):
    monkeypatch.setattr(check_archive_size, "archive_bytes", lambda tree_ish: 3 * MIB)

    assert check_archive_size.main(["--max-bytes", str(2 * MIB)]) == 1
    assert capsys.readouterr().out.startswith("::error::GitHub's archive of this tree is 3.00 MiB")
