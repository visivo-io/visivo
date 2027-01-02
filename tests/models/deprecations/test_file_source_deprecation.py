"""csv and xls sources are deprecated, and migrate to file sources that read the same data."""

import os

import duckdb
import pytest
import yaml

from visivo.commands.migrate_phase import migrate_phase
from visivo.models.deprecations import DeprecationChecker
from visivo.models.deprecations.file_source_deprecation import migrate_document
from visivo.models.project import Project
from visivo.models.sources.csv_source import CSVFileSource
from visivo.models.sources.excel_source import ExcelFileSource
from visivo.models.sources.file_source import FileSource


def _project(**kwargs):
    return Project(name="p", dashboards=[], **kwargs)


def _write_project(tmp_path, text, name="project.visivo.yml"):
    (tmp_path / name).write_text(text)
    return tmp_path / name


@pytest.mark.parametrize("type_, file", [("csv", "a.csv"), ("xls", "a.xlsx")])
def test_warns_for_each_source_that_uses_an_old_type(type_, file):
    project = _project(sources=[{"name": "old", "type": type_, "file": file}])
    (warning,) = DeprecationChecker().check_all(project)
    assert "'old'" in warning.message and "type: file" in warning.message
    assert "visivo migrate" in warning.migration
    assert warning.removal_version == "3.0.0"


def test_warns_for_a_source_defined_inline_on_a_model():
    source = {"name": "old", "type": "csv", "file": "a.csv"}
    project = _project(models=[{"name": "m", "sql": "select 1", "source": source}])
    assert len(DeprecationChecker().check_all(project)) == 1


def test_does_not_warn_for_a_file_source():
    project = _project(sources=[{"name": "new", "type": "file", "file": "a.csv"}])
    assert DeprecationChecker().check_all(project) == []


@pytest.mark.parametrize(
    "old, new",
    [
        (
            {"type": "csv", "file": "a.csv"},
            {"type": "file", "file": "a.csv", "delimiter": ","},
        ),
        (
            {"type": "csv", "file": "a.csv", "delimiter": ";", "has_header": False},
            {"type": "file", "file": "a.csv", "delimiter": ";", "has_header": False},
        ),
        (
            {"type": "csv", "file": "a.dat"},
            {"type": "file", "file": "a.dat", "format": "csv", "delimiter": ","},
        ),
        (
            {"type": "csv", "file": "${env.DATA}"},
            {"type": "file", "file": "${env.DATA}", "format": "csv", "delimiter": ","},
        ),
        (
            {"type": "xls", "file": "a.xlsx", "sheet": "FY26"},
            {"type": "file", "file": "a.xlsx", "sheet": "FY26"},
        ),
        (
            {"type": "xls", "file": "a.xlsx", "delimiter": ",", "encoding": "utf-8"},
            {"type": "file", "file": "a.xlsx"},
        ),
    ],
)
def test_migrated_config(old, new):
    config = {"name": "s", **old}
    assert len(migrate_document({"sources": [config]})) == 1
    assert config == {"name": "s", **new}
    FileSource(**config)


def test_says_when_an_encoding_starts_to_apply():
    (description,) = migrate_document(
        {"name": "s", "type": "csv", "file": "a.csv", "encoding": "latin-1"}
    )
    assert "latin-1" in description and "now applies" in description


def test_leaves_other_things_named_csv_alone():
    document = {
        "sources": [{"name": "db", "type": "duckdb", "seeds": [{"file": "a", "format": "csv"}]}],
        "models": [{"name": "csv", "sql": "select * from csv"}],
        "insights": [{"name": "i", "props": {"type": "csv"}}],
    }
    assert migrate_document(document) == []


def test_apply_rewrites_the_project_and_keeps_comments(tmp_path):
    path = _write_project(
        tmp_path,
        """name: p
sources:
  # keep me
  - name: sales
    type: csv
    file: "data/sales.csv"
models:
  - name: m
    source:
      name: inline
      type: xls
      file: data/book.xlsx
    sql: select * from inline
""",
    )
    before = path.read_text()
    migrate_phase(str(tmp_path), dry_run=True)
    assert path.read_text() == before

    migrate_phase(str(tmp_path), dry_run=False)
    text = path.read_text()
    config = yaml.safe_load(text)
    assert "# keep me" in text and '"data/sales.csv"' in text
    assert config["sources"][0]["type"] == config["models"][0]["source"]["type"] == "file"

    migrate_phase(str(tmp_path), dry_run=False)
    assert path.read_text() == text


def test_one_file_that_needs_two_migrations_gets_both(tmp_path):
    path = _write_project(
        tmp_path,
        """name: p
sources:
  - name: sales
    type: csv
    file: sales.csv
models:
  - name: quests
    args: [echo, "x"]
""",
    )
    (rewrite,) = DeprecationChecker().get_all_rewrites(str(tmp_path))
    assert len(rewrite.descriptions) == 2

    migrate_phase(str(tmp_path), dry_run=False)
    config = yaml.safe_load(path.read_text())
    assert [s["type"] for s in config["sources"]] == ["file", "duckdb"]
    assert "args" not in config["models"][0]


def test_migrates_markdown_fences_only_when_asked(tmp_path):
    _write_project(tmp_path, "name: p\n")
    readme = _write_project(
        tmp_path,
        "``` yaml\nsources:\n  - name: s\n    type: csv\n    file: a.csv\n```\n",
        name="README.md",
    )
    migrate_phase(str(tmp_path), dry_run=False)
    assert "type: csv" in readme.read_text()
    migrate_phase(str(tmp_path), dry_run=False, include_markdown=True)
    assert "type: file" in readme.read_text()


@pytest.mark.parametrize(
    "content, options",
    [
        ("a,b\n1,x\n2,y\n", {}),
        ("a;b,c\n1;2,3\n4;5,6\n", {}),
        ("a|b\n1|x\n", {"delimiter": "|"}),
        ("1,x\n2,y\n", {"has_header": False}),
        ("Pay ($),Pay\n1,2\n", {"normalize_names": True}),
    ],
)
def test_a_migrated_csv_source_reads_the_same_rows(tmp_path, content, options):
    path = tmp_path / "data.csv"
    path.write_text(content)
    config = {"name": "s", "type": "csv", "file": str(path), **options}
    old = CSVFileSource(**config).read_sql("select * from s")
    migrate_document(config)
    assert FileSource(**config).read_sql("select * from s") == old


def test_a_migrated_excel_source_reads_the_same_rows(tmp_path):
    path = os.path.join(tmp_path, "book.xlsx")
    connection = duckdb.connect()
    connection.execute("INSTALL excel; LOAD excel")
    connection.execute(f"COPY (SELECT 1 AS a, 'x' AS b) TO '{path}' (FORMAT xlsx, HEADER true)")
    config = {"name": "s", "type": "xls", "file": path, "encoding": "utf-8"}
    old = ExcelFileSource(**config).read_sql("select * from s")
    migrate_document(config)
    assert FileSource(**config).read_sql("select * from s") == old
