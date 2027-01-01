"""
Base class for sources that use DuckDB as their underlying engine.
"""

from typing import Dict, List, Any, Optional, ClassVar, Set, Tuple
from abc import abstractmethod
import click
from visivo.models.sources.source import Source
from visivo.logger.logger import Logger
from sqlglot import exp
from sqlglot.schema import MappingSchema
from visivo.query.sqlglot_type_mapper import SqlglotTypeMapper

_SYSTEM_CATALOGS = "('system', 'temp')"
_SYSTEM_SCHEMAS = "('information_schema', 'pg_catalog')"

_VISIBLE_TABLE_FILTER = f"""table_catalog NOT IN {_SYSTEM_CATALOGS}
    AND table_schema NOT IN {_SYSTEM_SCHEMAS}
    AND table_name NOT LIKE 'duckdb_%'
    AND table_name NOT LIKE 'sqlite_%'
    AND table_name NOT LIKE 'pragma_%'"""

_TABLE_ORDER = (
    "table_catalog != current_database(), table_catalog, "
    "table_schema != 'main', table_schema, table_name"
)


class BaseDuckdbSource(Source):
    """
    Base class for sources that use DuckDB as their underlying database engine.

    This includes:
    - DuckDB database files
    - Any data file DuckDB reads (via ``FileSource``)
    - CSV files (via DuckDB's read_csv_auto)
    - Excel files (via DuckDB's read_xlsx)
    """

    def get_dialect(self):
        """All DuckDB-based sources use the duckdb dialect."""
        return "duckdb"

    def get_sqlglot_dialect(self):
        return self.get_dialect()

    def description(self):
        """Return a description of this source for logging and error messages."""
        return f"{self.type} source '{self.name}'"

    @abstractmethod
    def get_connection(self, read_only: bool = False):
        """Create a DuckDB connection. Must be implemented by subclasses."""
        raise NotImplementedError(f"No get_connection method implemented for {self.type}")

    @abstractmethod
    def _setup_connection(self, connection, **kwargs):
        """Setup the DuckDB connection (create views, attach databases, etc.)."""
        raise NotImplementedError(f"No _setup_connection method implemented for {self.type}")

    def read_sql(self, query: str, **kwargs):
        """Execute a SQL query against the DuckDB connection."""
        try:
            with self.connect(read_only=True, **kwargs) as connection:
                result = connection.execute(query)
                columns = [desc[0] for desc in result.description] if result.description else []
                rows = result.fetchall()
                return [dict(zip(columns, row)) for row in rows]
        except Exception as err:
            raise click.ClickException(
                f"Error executing query on {self.type} source '{self.name}': {str(err)}"
            )

    def connect(self, read_only: bool = False, **kwargs):
        """Return a context manager for DuckDB connections."""
        return DuckdbConnection(source=self, read_only=read_only, **kwargs)

    def write_dataframe(self, table_name: str, data_frame, replace: bool = True):
        """Write a Polars DataFrame to a table in this DuckDB database."""
        try:
            with self.connect(read_only=False) as connection:
                connection.register("visivo_write_data_frame", data_frame)
                if replace:
                    connection.execute(
                        f"CREATE OR REPLACE TABLE {table_name} AS SELECT * FROM visivo_write_data_frame"
                    )
                else:
                    connection.execute(
                        f"CREATE TABLE IF NOT EXISTS {table_name} AS "
                        "SELECT * FROM visivo_write_data_frame WHERE FALSE"
                    )
                    connection.execute(
                        f"INSERT INTO {table_name} SELECT * FROM visivo_write_data_frame"
                    )
        except Exception as err:
            raise click.ClickException(
                f"Error writing table '{table_name}' to {self.type} source '{self.name}': {str(err)}"
            )

    def write_file(self, seed, path: str, replace: bool = True):
        """Load a ``file`` seed with DuckDB's native reader, straight into this database."""
        table = self._quote_table(seed.table_name)
        reader = seed.reader_sql(path)
        try:
            with self.connect(read_only=False) as connection:
                seed.prepare_connection(connection)
                if replace:
                    connection.execute(f"CREATE OR REPLACE TABLE {table} AS SELECT * FROM {reader}")
                else:
                    connection.execute(
                        f"CREATE TABLE IF NOT EXISTS {table} AS SELECT * FROM {reader} WHERE FALSE"
                    )
                    connection.execute(f"INSERT INTO {table} BY NAME SELECT * FROM {reader}")
        except click.ClickException:
            raise
        except Exception as err:
            raise click.ClickException(
                f"Error loading '{seed.file}' into table '{seed.table_name}' on "
                f"{self.type} source '{self.name}': {err}"
            )

    def table_exists(self, table_name: str) -> bool:
        """Targeted existence check for a single table (seed ``existing_table="skip"``).

        A single ``information_schema.tables`` lookup, not a full introspection. Any
        failure — most commonly the database file not existing yet on the first run —
        returns ``False`` so the seed runs and creates the table.
        """
        try:
            with self.connect(read_only=True) as connection:
                result = connection.execute(
                    "SELECT 1 FROM information_schema.tables WHERE table_name = ? LIMIT 1",
                    [table_name],
                ).fetchone()
                return result is not None
        except Exception:
            return False

    def get_default_context(self) -> Dict[str, str]:
        """Unqualified names resolve in the configured ``db_schema``, else ``main``.

        The catalog comes from the stored schema's ``metadata.database``, which is the
        name DuckDB gave this source's database when it was introspected.
        """
        schema = self.get_db_schema() if hasattr(self, "get_db_schema") else None
        return {"schema": schema or "main"}

    def get_schema(self, table_names: List[str] = None) -> Dict[str, Any]:
        """Introspect every table and view, keyed by its full ``database.schema.table`` path.

        Every attached database and every non-system schema is included, ``main`` too,
        and the SQLGlot schema is always nested ``{database: {schema: {table: ...}}}``.
        Which database and schema an unqualified name means is not stored here: the
        reader passes the source's default context (``get_default_context``) to SQLGlot.
        """
        try:
            with self.connect(read_only=True) as connection:
                database = connection.execute("SELECT current_database()").fetchone()[0]
                available_tables = self._get_available_tables_from_duckdb(connection, table_names)

                result = {
                    "tables": {},
                    "sqlglot_schema": MappingSchema(),
                    "metadata": {
                        "source_type": self.type,
                        "database": database,
                        "total_tables": 0,
                        "total_columns": 0,
                    },
                }

                for table in available_tables:
                    table_key = self._table_key(table)
                    table_info = self._extract_table_schema_from_duckdb(connection, table)
                    if not table_info:
                        continue
                    result["tables"][table_key] = table_info

                    columns_dict = {
                        col_name: col_info["sqlglot_datatype"]
                        for col_name, col_info in table_info["columns"].items()
                    }
                    catalog, schema, name = table
                    try:
                        result["sqlglot_schema"].add_table(
                            exp.Table(
                                this=exp.to_identifier(name),
                                db=exp.to_identifier(schema),
                                catalog=exp.to_identifier(catalog),
                            ),
                            columns_dict,
                        )
                    except Exception as e:
                        Logger.instance().debug(
                            f"Failed to add table '{table_key}' to SQLGlot schema: {e}"
                        )

                result["metadata"]["total_tables"] = len(result["tables"])
                result["metadata"]["total_columns"] = sum(
                    len(table_info["columns"]) for table_info in result["tables"].values()
                )

                Logger.instance().debug(
                    f"Built DuckDB schema for '{self.name}' with {result['metadata']['total_tables']} tables"
                )

                return result

        except Exception as e:
            Logger.instance().error(
                f"Error building schema for {self.type} source {self.name}: {e}"
            )
            return {
                "tables": {},
                "sqlglot_schema": MappingSchema(),
                "metadata": {
                    "error": str(e),
                    "total_tables": 0,
                    "total_columns": 0,
                    "source_type": self.type,
                },
            }

    def _get_available_tables_from_duckdb(
        self, connection, table_names: List[str] = None
    ) -> List[Tuple[str, str, str]]:
        """``(database, schema, table)`` for every table and view outside the system catalogs.

        ``table_names`` matches a bare table name, ``schema.table`` or the full path.
        """
        # File sources create views, not tables, so both are listed.
        try:
            tables_result = connection.execute(f"""
                SELECT table_catalog, table_schema, table_name FROM (
                    SELECT table_catalog, table_schema, table_name
                    FROM information_schema.tables
                    UNION ALL
                    SELECT table_catalog, table_schema, table_name
                    FROM information_schema.views
                )
                WHERE {_VISIBLE_TABLE_FILTER}
                ORDER BY {_TABLE_ORDER}
            """)
            all_tables = [tuple(row) for row in tables_result.fetchall()]
            Logger.instance().debug(f"Found tables/views in DuckDB: {all_tables}")
        except Exception as e:
            Logger.instance().error(f"Error getting tables from DuckDB: {e}")
            try:
                result = connection.execute(f"""
                    SELECT table_catalog, table_schema, table_name
                    FROM information_schema.tables
                    WHERE {_VISIBLE_TABLE_FILTER}
                    ORDER BY {_TABLE_ORDER}
                """)
                all_tables = [tuple(row) for row in result.fetchall()]
                Logger.instance().debug(f"Fallback found tables: {all_tables}")
            except Exception as e2:
                Logger.instance().debug(f"Fallback query also failed: {e2}")
                return []

        if table_names:
            return [t for t in all_tables if self._matches(t, table_names)]
        return all_tables

    @staticmethod
    def _matches(table: Tuple[str, str, str], table_names: List[str]) -> bool:
        catalog, schema, name = table
        return bool(
            {name, f"{schema}.{name}", f"{catalog}.{schema}.{name}"}.intersection(table_names)
        )

    @staticmethod
    def _table_key(table: Tuple[str, ...]) -> str:
        return ".".join(table)

    @staticmethod
    def _quote_table(*parts: str) -> str:
        return ".".join('"' + part.replace('"', '""') + '"' for part in parts)

    def _extract_table_schema_from_duckdb(
        self, connection, table: Tuple[str, str, str]
    ) -> Optional[Dict[str, Any]]:
        """Extract schema information for a single table using DuckDB's DESCRIBE."""
        catalog, schema_name, table_name = table
        try:
            result = connection.execute(f"DESCRIBE {self._quote_table(*table)}")
            columns_info = result.fetchall()

            if not columns_info:
                return None

            # Process columns - DuckDB DESCRIBE returns: column_name, column_type, null, key, default, extra
            table_schema = {
                "columns": {},
                "metadata": {
                    "database": catalog,
                    "schema": schema_name,
                    "table_name": table_name,
                    "column_count": len(columns_info),
                },
            }

            for col_info in columns_info:
                col_name = col_info[0]  # column_name
                col_type_str = col_info[1]  # column_type
                is_nullable = col_info[2] == "YES"  # null

                # Convert DuckDB type string to SQLGlot DataType
                sqlglot_datatype = SqlglotTypeMapper._parse_type_string(
                    col_type_str, dialect="duckdb"
                )

                table_schema["columns"][col_name] = {
                    "type": col_type_str,
                    "nullable": is_nullable,
                    "sqlglot_datatype": sqlglot_datatype,
                    "sqlglot_type_info": SqlglotTypeMapper.serialize_datatype(sqlglot_datatype),
                }

            return table_schema

        except Exception as e:
            Logger.instance().debug(f"Error extracting schema for table {table_name}: {e}")
            return None

    # --- Granular introspection methods ---

    SYSTEM_SCHEMAS: ClassVar[Set[str]] = {"information_schema", "pg_catalog"}

    def get_schemas(self, database_name: str) -> List[str]:
        """DuckDB typically has 'main' schema only."""
        with self.connect(read_only=True) as connection:
            result = connection.execute("""
                SELECT DISTINCT schema_name
                FROM information_schema.schemata
                WHERE schema_name NOT IN ('information_schema', 'pg_catalog')
                ORDER BY schema_name
            """)
            return [row[0] for row in result.fetchall()]

    def get_tables(
        self, database_name: str, schema_name: Optional[str] = None
    ) -> List[Dict[str, str]]:
        """Get tables and views, similar to existing _get_available_tables_from_duckdb()."""
        schema = schema_name or self.get_default_context()["schema"]

        with self.connect(read_only=True) as connection:
            result = connection.execute(
                """
                SELECT table_name, 'table' as type FROM information_schema.tables
                WHERE table_schema = ?
                AND table_name NOT LIKE 'duckdb_%' AND table_name NOT LIKE 'sqlite_%'
                AND table_name NOT LIKE 'pragma_%'
                UNION ALL
                SELECT table_name, 'view' as type FROM information_schema.views
                WHERE table_schema = ?
                AND table_name NOT LIKE 'duckdb_%' AND table_name NOT LIKE 'sqlite_%'
                AND table_name NOT LIKE 'pragma_%'
                ORDER BY table_name
            """,
                [schema, schema],
            )
            return [{"name": row[0], "type": row[1]} for row in result.fetchall()]

    def get_columns(
        self, database_name: str, table_name: str, schema_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Use DESCRIBE, similar to existing _extract_table_schema_from_duckdb()."""
        schema = schema_name or self.get_default_context()["schema"]
        with self.connect(read_only=True) as connection:
            result = connection.execute(f"DESCRIBE {self._quote_table(schema, table_name)}")
            return [
                {"name": row[0], "type": row[1], "nullable": row[2] == "YES"}
                for row in result.fetchall()
            ]

    def get_table_preview(
        self,
        database_name: str,
        table_name: str,
        schema_name: Optional[str] = None,
        limit: int = 100,
    ) -> Dict[str, Any]:
        """Preview data using existing read_sql()."""
        # Clamp limit to valid range
        limit = min(max(limit, 1), 1000)
        parts = (schema_name, table_name) if schema_name else (table_name,)
        rows = self.read_sql(f"SELECT * FROM {self._quote_table(*parts)} LIMIT {limit}")
        columns = list(rows[0].keys()) if rows else []
        return {"columns": columns, "rows": rows, "row_count": len(rows)}


class DuckdbConnection:
    """Context manager for DuckDB connections."""

    def __init__(self, source: BaseDuckdbSource, read_only: bool = False, **kwargs):
        self.source = source
        self.read_only = read_only
        self.kwargs = kwargs
        self.connection = None

    def __enter__(self):
        self.connection = self.source.get_connection(read_only=self.read_only)
        try:
            self.source._setup_connection(self.connection, read_only=self.read_only, **self.kwargs)
        except Exception:
            self.connection.close()
            self.connection = None
            raise
        return self.connection

    def __exit__(self, exc_type, exc_val, exc_tb):
        if self.connection:
            self.connection.close()
            self.connection = None
