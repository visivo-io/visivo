"""Moves ``csv`` and ``xls`` sources to the ``file`` source that replaces them."""

from typing import TYPE_CHECKING, Dict, List, Optional

from visivo.models.deprecations.base_deprecation import (
    BaseDeprecationChecker,
    DeprecationWarning,
    RewriteAction,
)
from visivo.models.deprecations.yaml_rewrites import rewrite_project_files
from visivo.models.sources.file_formats import format_for_path

if TYPE_CHECKING:
    from visivo.models.project import Project

REPLACED_TYPES = {"csv": "csv", "xls": "xlsx"}  # source type -> `format` of a file source
REMOVAL_VERSION = "3.0.0"


def _is_replaced_source(node) -> bool:
    return (
        isinstance(node, dict)
        and isinstance(node.get("type"), str)
        and node["type"] in REPLACED_TYPES
        and isinstance(node.get("file"), str)
    )


def migrate_source(source) -> str:
    """Turn one csv or xls source into a file source that reads the same data, in place."""
    old_type = source["type"]
    format_name = REPLACED_TYPES[old_type]
    notes = []
    source["type"] = "file"

    inferred = format_for_path(source["file"])
    if inferred is None or inferred.name != format_name:
        source["format"] = format_name

    if old_type == "csv":
        # A csv source always split on a comma; a file source detects the delimiter.
        if source.get("delimiter") is None:
            source["delimiter"] = ","
        if source.get("encoding") is not None:
            notes.append(f"encoding '{source['encoding']}' was ignored before and now applies")
    else:
        for option in ("delimiter", "encoding"):
            if option in source:
                del source[option]
                notes.append(f"removed '{option}', which had no effect")

    label = f"source '{source['name']}'" if source.get("name") else "inline source"
    note = f" ({'; '.join(notes)})" if notes else ""
    return f"{label}: type {old_type} -> type file{note}"


def migrate_document(node) -> List[str]:
    """Migrate every csv and xls source in a parsed document, inline ones included."""
    descriptions = []
    if _is_replaced_source(node):
        descriptions.append(migrate_source(node))
    if isinstance(node, dict):
        children = list(node.values())
    else:
        children = node if isinstance(node, list) else []
    for child in children:
        descriptions.extend(migrate_document(child))
    return descriptions


class FileSourceDeprecationChecker(BaseDeprecationChecker):
    def check(self, project: "Project") -> List[DeprecationWarning]:
        from visivo.models.dag import all_descendants_of_type
        from visivo.models.sources.csv_source import CSVFileSource
        from visivo.models.sources.excel_source import ExcelFileSource

        sources = all_descendants_of_type(type=(CSVFileSource, ExcelFileSource), dag=project.dag())
        return [
            DeprecationWarning(
                feature=f"Source type '{source.type}'",
                message=f"Source '{source.name}' uses `type: {source.type}`. Use `type: file`.",
                migration="Run `visivo migrate` to see the change and `visivo migrate --apply` "
                "to make it.",
                removal_version=REMOVAL_VERSION,
                location=str(getattr(source, "file_path", None) or ""),
            )
            for source in sources
        ]

    def can_migrate(self) -> bool:
        return True

    def get_rewrites_from_files(
        self,
        working_dir: str,
        include_markdown: bool = False,
        contents: Optional[Dict[str, str]] = None,
    ) -> List[RewriteAction]:
        return rewrite_project_files(working_dir, include_markdown, migrate_document, contents)
