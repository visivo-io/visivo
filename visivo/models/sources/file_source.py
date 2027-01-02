import os
from typing import Literal, Optional

import click
from pydantic import Field, model_validator

from visivo.models.sources.base_duckdb_source import BaseDuckdbSource
from visivo.models.sources.file_formats import (
    FILE_FORMATS,
    FileFormat,
    default_delimiter,
    extension_in,
    file_reader_sql,
    format_for_path,
    load_duckdb_extension,
)
from visivo.models.sources.project_root import resolve_project_path
from visivo.models.sources.tidy_columns import select_list

FileFormatName = Literal[
    "csv", "xlsx", "parquet", "json", "avro", "vortex", "geo", "lance", "delta", "iceberg"
]

_DATABASE_TYPES = {".duckdb": "duckdb", ".sqlite": "sqlite", ".sqlite3": "sqlite"}


class FileSource(BaseDuckdbSource):
    """
    FileSources let you query a data file with SQL, with no database required. Visivo reads
    the file with DuckDB and exposes it as a view named after the source.

    The format comes from the file's extension:

    | Format | Extensions |
    |--------|------------|
    | `csv` | `.csv`, `.tsv`, `.tab`, `.txt`, each also as `.gz` or `.zst` |
    | `xlsx` | `.xlsx` |
    | `parquet` | `.parquet`, `.pq` |
    | `json` | `.json`, `.jsonl`, `.ndjson`, each also as `.gz` or `.zst` |
    | `avro` | `.avro` |
    | `vortex` | `.vortex` |
    | `geo` | `.geojson`, `.geojsonl`, `.topojson`, `.gpkg`, `.kml`, `.fgb`, `.gml`, `.gpx`, `.shp` |
    | `lance` | `.lance` (a directory) |
    | `delta` | a Delta Lake table directory; set `format: delta` |
    | `iceberg` | an Iceberg table directory; set `format: iceberg` |

    Set `format` when the extension does not say. A geometry column is read as WKT text.
    For a DuckDB or SQLite database file, use a `duckdb` or `sqlite` source. To join several
    files in one database, use `seeds` on a database source.

    DuckDB downloads an extension the first time it reads any format other than CSV, Parquet
    or JSON.

    !!! example

        ``` yaml
        sources:
          - name: trips
            type: file
            file: data/trips.parquet

        models:
          - name: long_trips
            source: ${ref(trips)}
            sql: SELECT * FROM trips WHERE miles > 10
        ```
    """

    type: Literal["file"]
    file: str = Field(
        ...,
        description=(
            "Path to the data file, relative to the project directory. For `lance`, `delta` "
            "and `iceberg`, the path to the table's directory."
        ),
    )
    format: Optional[FileFormatName] = Field(
        None, description="The file's format. Inferred from the file extension when not set."
    )
    has_header: Optional[bool] = Field(
        None,
        description=(
            "CSV and Excel only: whether the first row holds column names. Defaults to true."
        ),
    )
    delimiter: Optional[str] = Field(
        None,
        description=(
            "CSV only: the character between values. Detected when not set; `.tsv` and `.tab` "
            "files use a tab."
        ),
    )
    encoding: Optional[str] = Field(
        None,
        description="CSV only: the text encoding, such as `latin-1` or `utf-16`. Defaults to UTF-8.",
    )
    sheet: Optional[str] = Field(
        None, description="Excel only: the worksheet to read. Defaults to the first sheet."
    )
    layer: Optional[str] = Field(
        None, description="Geospatial only: the layer to read. Defaults to the first layer."
    )
    normalize_names: Optional[bool] = Field(
        False,
        description=(
            "Rename columns to lowercase words joined by underscores, so a header like "
            "`Status (checked Nov 3)` becomes `status_checked_nov_3` and can be named in SQL "
            "without quotes. Repeated names are numbered (`pay`, `pay_2`)."
        ),
    )

    @model_validator(mode="after")
    def check_format_and_options(self):
        file_format = self.file_format()
        if file_format is None:
            database = extension_in(self.file, _DATABASE_TYPES)
            if database:
                type_ = _DATABASE_TYPES[database]
                raise ValueError(
                    f"'{self.file}' is a database file. Use `type: {type_}` with "
                    f"`database: {self.file}`."
                )
            if extension_in(self.file, [".xls"]):
                raise ValueError(
                    f"'{self.file}' is an older Excel file, which DuckDB cannot read. "
                    "Save it as .xlsx."
                )
            raise ValueError(
                f"Cannot tell the format of '{self.file}'. Set `format` to one of "
                f"{', '.join(FILE_FORMATS)}."
            )
        for option in ("has_header", "delimiter", "encoding", "sheet", "layer"):
            if getattr(self, option) is not None and option not in file_format.options:
                readers = [f.label for f in FILE_FORMATS.values() if option in f.options]
                raise ValueError(f"`{option}` applies only to {' and '.join(readers)} files.")
        return self

    def file_format(self) -> Optional[FileFormat]:
        return FILE_FORMATS[self.format] if self.format else format_for_path(self.file)

    def description(self):
        """Return a description of this source for logging and error messages."""
        return f"{self.type} source '{self.name}' (file: {self.file})"

    def get_connection(self, read_only: bool = False):
        """Create an in-memory DuckDB connection."""
        import duckdb

        path = resolve_project_path(self.file)
        file_format = self.file_format()
        if not os.path.exists(path):
            raise click.ClickException(f"File not found for source '{self.name}': {self.file}")
        if os.path.isdir(path) != file_format.is_directory:
            expected = "directory" if file_format.is_directory else "file"
            raise click.ClickException(
                f"Source '{self.name}' reads {file_format.label} from a {expected}, and "
                f"{self.file} is not one."
            )
        return duckdb.connect(":memory:")

    def _reader_options(self, file_format: FileFormat) -> dict:
        header = self.has_header is not False
        if file_format.name == "csv":
            return {
                "delim": self.delimiter or default_delimiter(self.file),
                "header": header,
                "encoding": self.encoding,
            }
        if file_format.name == "xlsx":
            return {"header": header, "sheet": self.sheet}
        return {"layer": self.layer}

    def _setup_connection(self, connection, **kwargs):
        """Create a view named after the source over the file."""
        file_format = self.file_format()
        load_duckdb_extension(connection, file_format, f"Source '{self.name}'")
        reader = file_reader_sql(
            file_format, resolve_project_path(self.file), **self._reader_options(file_format)
        )
        try:
            if file_format.name == "iceberg":
                # Most catalogs write no version hint, and DuckDB then refuses the table.
                connection.execute("SET unsafe_enable_version_guessing = true")
            columns = select_list(
                connection,
                reader,
                bool(self.normalize_names),
                geometry_as_text=file_format.name in ("geo", "parquet"),
            )
            connection.execute(
                f"CREATE VIEW {self._quote_table(self.name)} AS SELECT {columns} FROM {reader}"
            )
        except Exception as err:
            raise click.ClickException(
                f"Could not read {self.file} as {file_format.label} for source "
                f"'{self.name}': {err}"
            )
