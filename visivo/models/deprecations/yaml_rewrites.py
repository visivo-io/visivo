"""Rewrites the YAML in project files and in markdown fences, keeping comments and quotes."""

import io
import os
import re
from typing import Callable, Dict, Iterator, List, Optional, Tuple

from ruamel.yaml import YAML

from visivo.models.deprecations.base_deprecation import RewriteAction
from visivo.utils import list_all_ymls_in_dir

# ```yaml / ```yml fenced blocks in markdown, capturing the block body. The
# fence may be indented — mkdocs nests them inside tabbed content — so the
# indent is captured and the closing fence must match it.
MARKDOWN_YAML_FENCE = re.compile(
    r"(?P<indent>[ \t]*)(?P<open>``` ?ya?ml[^\n]*\n)(?P<body>.*?)(?P<close>^(?P=indent)```)",
    re.M | re.S,
)

# Changes a parsed document in place and returns one description per change.
MigrateDocument = Callable[[object], Optional[List[str]]]
Rewritten = Optional[Tuple[str, List[str]]]


def round_trip_yaml() -> YAML:
    yaml = YAML()
    yaml.preserve_quotes = True
    yaml.width = 4096  # don't re-wrap long scalars
    yaml.indent(mapping=2, sequence=4, offset=2)
    return yaml


def rewrite_yaml_text(text: str, migrate_document: MigrateDocument) -> Rewritten:
    """The migrated text and what changed, or None when nothing did."""
    yaml = round_trip_yaml()
    try:
        document = yaml.load(text)
    except Exception:
        return None

    descriptions = migrate_document(document)
    if not descriptions:
        return None

    stream = io.StringIO()
    yaml.dump(document, stream)
    return stream.getvalue(), descriptions


def _dedent(text: str, indent: str) -> str:
    if not indent:
        return text
    return "".join(
        line[len(indent) :] if line.startswith(indent) else line
        for line in text.splitlines(keepends=True)
    )


def _indent(text: str, indent: str) -> str:
    if not indent:
        return text
    return "".join(
        f"{indent}{line}" if line.strip() else line for line in text.splitlines(keepends=True)
    )


def rewrite_markdown_text(text: str, migrate_document: MigrateDocument) -> Rewritten:
    """``rewrite_yaml_text`` for every yaml fence of a markdown string."""
    descriptions = []

    def replace(match):
        indent = match.group("indent")
        migrated = rewrite_yaml_text(_dedent(match.group("body"), indent), migrate_document)
        if not migrated:
            return match.group(0)
        body, block_descriptions = migrated
        descriptions.extend(block_descriptions)
        return f"{indent}{match.group('open')}{_indent(body, indent)}{match.group('close')}"

    result = MARKDOWN_YAML_FENCE.sub(replace, text)
    if not descriptions:
        return None
    return result, descriptions


def project_files(
    working_dir: str, include_markdown: bool, contents: Optional[Dict[str, str]] = None
) -> Iterator[Tuple[str, str, bool]]:
    """``(path, text, is_markdown)`` for each readable file.

    ``contents`` holds the text an earlier checker already rewrote, by path.
    """
    contents = contents or {}
    paths = [(str(path), False) for path in list_all_ymls_in_dir(working_dir)]
    if include_markdown:
        for root, _dirs, files in os.walk(working_dir):
            if any(part.startswith(".") for part in root.split(os.sep)):
                continue
            paths.extend((os.path.join(root, name), True) for name in files if name.endswith(".md"))

    for path, is_markdown in paths:
        if path in contents:
            yield path, contents[path], is_markdown
            continue
        try:
            with open(path, "r") as file:
                yield path, file.read(), is_markdown
        except (OSError, UnicodeDecodeError):
            continue


def yaml_bodies(text: str, is_markdown: bool) -> List[str]:
    if not is_markdown:
        return [text]
    return [match.group("body") for match in MARKDOWN_YAML_FENCE.finditer(text)]


def rewrite_project_files(
    working_dir: str,
    include_markdown: bool,
    migrate_document: MigrateDocument,
    contents: Optional[Dict[str, str]] = None,
) -> List[RewriteAction]:
    rewrites = []
    for path, text, is_markdown in project_files(working_dir, include_markdown, contents):
        rewrite = rewrite_markdown_text if is_markdown else rewrite_yaml_text
        migrated = rewrite(text, migrate_document)
        if migrated:
            new_content, descriptions = migrated
            rewrites.append(
                RewriteAction(file_path=path, new_content=new_content, descriptions=descriptions)
            )
    return rewrites
