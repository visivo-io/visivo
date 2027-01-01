"""The file formats DuckDB reads, for every source, seed and upload that names a file."""

import glob
import os
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

import click

_COMPRESSION_SUFFIXES = (".gz", ".zst")

# GDAL picks a driver from a file's content, and some drivers (OGR_VRT) open other files.
_GEO_DRIVERS = (
    "GeoJSON",
    "GeoJSONSeq",
    "TopoJSON",
    "GPKG",
    "KML",
    "FlatGeobuf",
    "GML",
    "GPX",
    "ESRI Shapefile",
)


@dataclass(frozen=True)
class FileFormat:
    name: str
    label: str
    extensions: Tuple[str, ...]
    reader: str
    duckdb_extension: Optional[str] = None
    options: Tuple[str, ...] = ()
    compressible: bool = False
    expands_globs: bool = True
    is_directory: bool = False
    not_uploadable: Tuple[str, ...] = ()

    @property
    def all_extensions(self) -> Tuple[str, ...]:
        if not self.compressible:
            return self.extensions
        return self.extensions + tuple(
            f"{extension}{suffix}"
            for extension in self.extensions
            for suffix in _COMPRESSION_SUFFIXES
        )

    @property
    def upload_extensions(self) -> Tuple[str, ...]:
        """An upload is one file, so a format stored as a directory has none."""
        if self.is_directory:
            return ()
        return tuple(
            extension
            for extension in self.all_extensions
            if not extension.startswith(self.not_uploadable or ("/",))
        )


FILE_FORMATS: Dict[str, FileFormat] = {
    file_format.name: file_format
    for file_format in (
        FileFormat(
            "csv",
            "CSV",
            (".csv", ".tsv", ".tab", ".txt"),
            "read_csv",
            options=("has_header", "delimiter", "encoding"),
            compressible=True,
            not_uploadable=(".tab", ".txt"),
        ),
        FileFormat(
            "xlsx",
            "Excel",
            (".xlsx",),
            "read_xlsx",
            duckdb_extension="excel",
            options=("sheet", "has_header"),
        ),
        FileFormat("parquet", "Parquet", (".parquet", ".pq"), "read_parquet"),
        FileFormat("json", "JSON", (".json", ".jsonl", ".ndjson"), "read_json", compressible=True),
        FileFormat("avro", "Avro", (".avro",), "read_avro", duckdb_extension="avro"),
        FileFormat("vortex", "Vortex", (".vortex",), "read_vortex", duckdb_extension="vortex"),
        FileFormat(
            "geo",
            "Geospatial",
            (".geojson", ".geojsonl", ".topojson", ".gpkg", ".kml", ".fgb", ".gml", ".gpx", ".shp"),
            "ST_Read",
            duckdb_extension="spatial",
            options=("layer",),
            expands_globs=False,
            not_uploadable=(".shp",),
        ),
        FileFormat(
            "lance",
            "Lance",
            (".lance",),
            "",
            duckdb_extension="lance",
            expands_globs=False,
            is_directory=True,
        ),
        FileFormat(
            "delta",
            "Delta Lake",
            (),
            "delta_scan",
            duckdb_extension="delta",
            expands_globs=False,
            is_directory=True,
        ),
        FileFormat(
            "iceberg",
            "Iceberg",
            (),
            "iceberg_scan",
            duckdb_extension="iceberg",
            expands_globs=False,
            is_directory=True,
        ),
    )
}


def sql_string_literal(value: str) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def extension_in(path: str, extensions) -> Optional[str]:
    """The longest of ``extensions`` that ``path`` ends with, so ``a.csv.gz`` is ``.csv.gz``."""
    name = os.path.basename(path.rstrip("/\\")).lower()
    return max((e for e in extensions if name.endswith(e)), key=len, default=None)


def format_for_path(path: str) -> Optional[FileFormat]:
    return next(
        (f for f in FILE_FORMATS.values() if extension_in(path, f.all_extensions)),
        None,
    )


def default_delimiter(path: str) -> Optional[str]:
    tabbed = (".tsv", ".tab")
    compressed = tuple(f"{e}{suffix}" for e in tabbed for suffix in _COMPRESSION_SUFFIXES)
    return "\t" if extension_in(path, tabbed + compressed) else None


def load_duckdb_extension(connection, file_format: FileFormat, reader: str) -> None:
    """Load the DuckDB extension ``file_format`` needs. ``reader`` names who needs it."""
    extension = file_format.duckdb_extension
    if extension is None:
        return
    try:
        connection.execute(f"INSTALL {extension}")
        connection.execute(f"LOAD {extension}")
    except Exception as err:
        article = "an" if file_format.label[0] in "AEIOU" else "a"
        raise click.ClickException(
            f"{reader} reads {article} {file_format.label} file, which needs DuckDB's "
            f"{extension} extension. It could not be installed: {err}"
        )


def file_reader_sql(file_format: FileFormat, path: str, **options: Any) -> str:
    """The DuckDB expression that reads exactly ``path``, glob characters included."""
    target = sql_string_literal(glob.escape(path) if file_format.expands_globs else path)
    if file_format.name == "lance":
        return target
    arguments = [target]
    if file_format.name == "geo":
        drivers = ", ".join(sql_string_literal(driver) for driver in _GEO_DRIVERS)
        arguments.append(f"allowed_drivers = [{drivers}]")
    if file_format.name == "iceberg":
        arguments.append("allow_moved_paths = true")
    for name, value in options.items():
        if value is None:
            continue
        rendered = str(value).lower() if isinstance(value, bool) else sql_string_literal(value)
        arguments.append(f"{name} = {rendered}")
    return f"{file_format.reader}({', '.join(arguments)})"
