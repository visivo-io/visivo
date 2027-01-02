from typing import Literal, Optional, Dict, List, Any
from visivo.models.sources.base_duckdb_source import BaseDuckdbSource
from visivo.models.sources.project_root import resolve_project_path
from visivo.models.sources.file_formats import sql_string_literal
from visivo.models.sources.tidy_columns import select_list
from pydantic import ConfigDict, Field
import click
import glob
import os
from visivo.logger.logger import Logger


class CSVFileSource(BaseDuckdbSource):
    """
    CSVFileSources let you query a local CSV file directly with SQL — no database required.

    !!! warning "Deprecated"

        `type: csv` still works and is removed in v3.0.0. Use a
        [`file` source](../FileSource/index.md), which reads CSV and every other file
        format. `visivo migrate --apply` changes your project for you.

    The file is loaded into an in-memory DuckDB connection and exposed as a view named
    after the source, so models can `SELECT` from it like any other table. Use this for
    small, version-controlled datasets. To join several files, or a file and command
    output, in one database, use `seeds` on a database source instead.

    !!! example

        ``` yaml
        sources:
          - name: products_csv
            type: csv
            file: data/products.csv

        models:
          - name: products
            source: ${ref(products_csv)}
            sql: SELECT * FROM products_csv
        ```
    """

    model_config = ConfigDict(json_schema_extra={"deprecated": True})

    type: Literal["csv"]
    file: str = Field(..., description="Path to the CSV file, relative to the project directory.")
    delimiter: Optional[str] = Field(",", description="Character separating values in the file.")
    encoding: Optional[str] = Field("utf-8", description="Text encoding of the CSV file.")
    has_header: Optional[bool] = Field(
        True, description="Whether the first row of the file contains column names."
    )
    normalize_names: Optional[bool] = Field(
        False,
        description=(
            "Rename columns to lowercase words joined by underscores, so a header like "
            "`Status (checked Nov 3)` becomes `status_checked_nov_3` and can be named in SQL "
            "without quotes. Repeated names are numbered (`pay`, `pay_2`)."
        ),
    )

    def get_connection(self, read_only: bool = False):
        import duckdb

        """Create an in-memory DuckDB connection with the CSV loaded as a view."""
        try:
            if not os.path.exists(resolve_project_path(self.file)):
                raise click.ClickException(f"CSV file not found: {self.file}")

            connection = duckdb.connect(":memory:")
            return connection
        except Exception as err:
            raise click.ClickException(
                f"Error connecting to CSV source '{self.name}'. Full Error: {str(err)}"
            )

    def _setup_connection(self, connection, **kwargs):
        """Setup the DuckDB connection by creating a view from the CSV file."""
        path = sql_string_literal(glob.escape(resolve_project_path(self.file)))
        reader = (
            f"read_csv_auto({path}, delim={sql_string_literal(self.delimiter)}, "
            f"header={str(self.has_header).upper()})"
        )
        try:
            columns = select_list(connection, reader, bool(self.normalize_names))
            connection.execute(
                f"CREATE VIEW {self._quote_table(self.name)} AS SELECT {columns} FROM {reader}"
            )
        except Exception as e:
            raise click.ClickException(f"Error setting up CSV view: {e}")

    def description(self):
        """Return a description of this source for logging and error messages."""
        return f"{self.type} source '{self.name}' (file: {self.file})"
