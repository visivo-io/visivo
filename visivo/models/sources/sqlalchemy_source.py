from abc import ABC, abstractmethod
from typing import Any, Optional, Dict, List, ClassVar, Set
import click
from pydantic import PrivateAttr
from visivo.models.sources.source import Source
from sqlalchemy import (
    create_engine,
    event,
    text,
    inspect,
    Column,
    MetaData,
    Table,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    Numeric,
    Text,
    Time,
)
from sqlalchemy.pool import NullPool
from visivo.logger.logger import Logger
from copy import deepcopy
from visivo.query import json_values
from datetime import datetime, date, time
from decimal import Decimal
from sqlglot.schema import MappingSchema
from visivo.query.sqlglot_type_mapper import SqlglotTypeMapper

# A driver error is one sentence followed by the whole failing statement; only
# the sentence is actionable. Long enough for a real message, short enough that
# a sidebar rail stays readable.
_MAX_ERROR_CHARS = 200
# Failures are grouped by reason, so the message names a few example tables
# rather than all of them — 186 names is not more informative than 3.
_MAX_SAMPLE_TABLES = 3
# The server's wording for a rejected login; PostgreSQL and its forks share it.
_LOGIN_FAILURE_MARKER = "password authentication failed"


def _sqlalchemy_type_for(polars_dtype):
    """Map a Polars dtype to the SQLAlchemy column type used when writing a seed table.

    Anything without a natural SQL equivalent is written as text — see
    ``_cast_unsupported_columns_to_string``, which stringifies the matching column.
    """
    import polars as pl

    if polars_dtype == pl.Boolean:
        return Boolean
    if polars_dtype.is_integer():
        return BigInteger
    if polars_dtype.is_float():
        return Float
    if polars_dtype.is_decimal():
        return Numeric
    if polars_dtype == pl.Date:
        return Date
    if polars_dtype == pl.Datetime:
        return DateTime
    if polars_dtype == pl.Time:
        return Time
    return Text


def _cast_unsupported_columns_to_string(data_frame):
    """Stringify columns with no natural SQL type (lists, structs, ...).

    ``cast(pl.String)`` cannot flatten nested dtypes, so these go through
    ``map_elements`` instead — the alternative is the whole seed failing on one
    nested column.
    """
    import polars as pl

    unsupported = [
        name
        for name, dtype in data_frame.schema.items()
        if _sqlalchemy_type_for(dtype) is Text and dtype != pl.String
    ]
    if not unsupported:
        return data_frame
    return data_frame.with_columns(
        [
            (
                pl.col(name).map_elements(str, return_dtype=pl.String)
                if data_frame.schema[name].is_nested()
                else pl.col(name).cast(pl.String)
            )
            for name in unsupported
        ]
    )


class SqlalchemySource(Source, ABC):

    _engine: Any = PrivateAttr(default=None)
    after_connect: Optional[str] = None

    @abstractmethod
    def url(self):
        """Return the URL for this source."""
        raise NotImplementedError(f"No url method implemented for {self.type}")

    def write_dataframe(self, table_name: str, data_frame, replace: bool = True):
        """Write a Polars DataFrame to a table over this source's SQLAlchemy engine.

        Built on SQLAlchemy Core rather than ``polars.write_database`` because polars'
        sqlalchemy engine requires pandas, which Visivo does not depend on.
        """
        try:
            data_frame = _cast_unsupported_columns_to_string(data_frame)
            metadata = MetaData()
            table = Table(
                table_name,
                metadata,
                *[
                    Column(name, _sqlalchemy_type_for(dtype))
                    for name, dtype in data_frame.schema.items()
                ],
                schema=self.get_db_schema() if hasattr(self, "get_db_schema") else None,
            )

            engine = self.get_engine()
            with engine.begin() as connection:
                if replace:
                    table.drop(connection, checkfirst=True)
                table.create(connection, checkfirst=True)
                rows = data_frame.to_dicts()
                if rows:
                    connection.execute(table.insert(), rows)
        except Exception as err:
            raise click.ClickException(
                f"Error writing table '{table_name}' to {self.type} source '{self.name}': {str(err)}"
            )

    def table_exists(self, table_name: str) -> bool:
        """Targeted existence check for a single table (seed ``existing_table="skip"``).

        Uses SQLAlchemy's inspector ``has_table`` (dialect-correct) rather than a full
        introspection sweep. Any failure (unreachable DB, missing schema) returns
        ``False`` so the seed conservatively re-runs rather than being wrongly skipped.
        """
        try:
            schema = self.get_db_schema() if hasattr(self, "get_db_schema") else None
            return inspect(self.get_engine()).has_table(table_name, schema=schema)
        except Exception:
            return False

    def read_sql(self, query: str, **kwargs):
        with self.connect() as connection:
            query = text(query)
            results = connection.execute(query)
            columns = list(results.keys())
            data = results.fetchall()
            results.close()

        # Convert to list of dictionaries
        result_data = []
        for row in data:
            row_dict = {}
            for i, col in enumerate(columns):
                value = row[i]
                # Convert complex types to JSON strings for consistency
                if isinstance(value, (dict, list)):
                    value = json_values.dumps(value)
                row_dict[col] = value
            result_data.append(row_dict)

        return result_data

    def get_connection(self):

        try:
            connection = (
                self.get_engine().connect()
            )  # I wonder if creating mutltiple engines is part of the problem.
            if hasattr(self, "attach") and self.attach:
                for attachment in self.attach:
                    connection.execute(
                        text(
                            f"attach database '{attachment.source.database}' as {attachment.schema_name};"
                        )
                    )
            return connection
        except Exception as err:
            login_failure = self._login_failure_message(err)
            if login_failure:
                raise click.ClickException(login_failure)
            raise click.ClickException(
                f"Error connecting to source '{self.name}'. Ensure the database is running and the connection properties are correct. Full Error: {str(err)}"
            )

    def _login_failure_message(self, err) -> Optional[str]:
        """One line naming the source and user when the server rejected the login.

        Returns None for any other error. The driver text is dropped on purpose:
        it repeats the host and adds a library link the user cannot act on.
        """
        if _LOGIN_FAILURE_MARKER not in str(err).lower():
            return None
        try:
            user = self.get_username() if hasattr(self, "get_username") else None
        except Exception:
            user = None
        password = getattr(self, "password", None)
        env_names = password.get_env_var_names() if hasattr(password, "get_env_var_names") else []
        who = f"source '{self.name}' as '{user}'" if user else f"source '{self.name}'"
        references = ", ".join(f"${{env.{name}}}" for name in env_names)
        hint = (
            f"Check the password or the environment variable it reads ({references})."
            if env_names
            else "Check the password."
        )
        return f"Could not log in to {who}: password authentication failed. {hint}"

    def get_engine(self):

        if not self._engine:

            Logger.instance().debug(f"Creating engine for Source: {self.name}")
            self._engine = create_engine(
                self.url(), poolclass=NullPool, connect_args=self.connect_args()
            )

            @event.listens_for(self._engine, "connect")
            def connect(dbapi_connection, connection_record):
                if self.after_connect:
                    cursor_obj = dbapi_connection.cursor()
                    cursor_obj.execute(self.after_connect)
                    cursor_obj.close()

        return self._engine

    def __deepcopy__(self, memo):
        copied = self.model_copy(deep=False)
        # manually deepcopy only safe attrs
        for name, val in self.__dict__.items():
            if name != "_plugin_module":
                setattr(copied, name, deepcopy(val, memo))
        return copied

    def connect_args(self):
        return {}

    def list_databases(self):
        """Return a list of database names for this source.

        This method must be overridden by each source implementation to ensure
        proper connection testing and database discovery.
        """
        raise NotImplementedError(
            f"{self.__class__.__name__} must implement list_databases() method. "
            "This ensures proper connection testing rather than falsely returning a default."
        )

    def introspect(self):
        """Return metadata about databases, schemas, tables, and columns efficiently."""
        result = {"name": self.name, "type": self.type, "databases": []}
        db_names = self.list_databases()

        # Use read-only engine for introspection when available (DuckDB)
        engine = None
        try:
            if hasattr(self, "get_engine") and "read_only" in self.get_engine.__code__.co_varnames:
                engine = self.get_engine(read_only=True)
            else:
                engine = self.get_engine()

            dialect = engine.dialect.name

            # Handle different database paradigms efficiently
            if dialect.startswith(("duckdb", "mysql", "snowflake")):
                # These can access multiple databases via single connection
                result["databases"] = self._introspect_via_single_connection(engine, db_names)
            elif dialect.startswith("postgresql"):
                # PostgreSQL typically needs separate connections per database
                result["databases"] = self._introspect_via_multiple_connections(db_names)
            else:
                # Default to single connection approach for other dialects
                result["databases"] = self._introspect_via_single_connection(engine, db_names)

        except Exception as e:
            Logger.instance().error(f"Error during introspection for {self.name}: {str(e)}")
            result["error"] = str(e)
        finally:
            # Clean up if we created a temporary engine
            if engine and hasattr(self, "_read_only_engine") and engine == self._read_only_engine:
                pass  # Don't dispose cached engines
            elif engine and engine != self._engine:
                engine.dispose()

        return result

    def _introspect_via_single_connection(self, engine, db_names):
        """Introspect multiple databases using a single connection."""
        databases = []
        inspector = inspect(engine)
        dialect = engine.dialect.name

        with engine.connect() as conn:
            for db_name in db_names:
                try:
                    # Switch database context if needed (MySQL/Snowflake)
                    if dialect.startswith(("mysql", "snowflake")) and db_name != self.database:
                        conn.execute(text(f"USE {db_name}"))
                        # Need new inspector after database switch
                        inspector = inspect(engine)

                    db_entry = self._introspect_database(inspector, db_name)
                    databases.append(db_entry)

                except Exception as e:
                    Logger.instance().debug(f"Failed to introspect database {db_name}: {str(e)}")
                    databases.append({"name": db_name, "error": str(e)})

        return databases

    def _introspect_via_multiple_connections(self, db_names):
        """Introspect databases that require separate connections (PostgreSQL)."""
        databases = []

        for db_name in db_names:
            engine = None
            try:
                # Only create new engine if database is different
                if db_name != self.database:
                    src_copy = deepcopy(self)
                    src_copy.database = db_name
                    src_copy._engine = None
                    if hasattr(src_copy, "_read_only_engine"):
                        src_copy._read_only_engine = None
                    engine = src_copy.get_engine()
                else:
                    engine = self.get_engine()

                inspector = inspect(engine)
                db_entry = self._introspect_database(inspector, db_name)
                databases.append(db_entry)

            except Exception as e:
                Logger.instance().debug(f"Failed to introspect database {db_name}: {str(e)}")
                databases.append({"name": db_name, "error": str(e)})
            finally:
                # Only dispose if we created a temporary engine
                if engine and db_name != self.database:
                    engine.dispose()

        return databases

    def _introspect_database(self, inspector, db_name):
        """Introspect a single database using the provided inspector."""
        try:
            schemas = inspector.get_schema_names()
        except Exception:
            schemas = []

        db_entry = {"name": db_name}

        if schemas:
            db_entry["schemas"] = []
            for schema in schemas:
                try:
                    tables = inspector.get_table_names(schema=schema)
                except Exception:
                    tables = []

                table_entries = []
                for table in tables:
                    try:
                        cols = [c["name"] for c in inspector.get_columns(table, schema=schema)]
                    except Exception:
                        cols = []
                    table_entries.append(
                        {
                            "name": table,
                            "columns": cols,
                            "foreign_keys": self._introspect_foreign_keys(inspector, table, schema),
                        }
                    )

                db_entry["schemas"].append({"name": schema, "tables": table_entries})
        else:
            # No schemas, list tables directly
            try:
                tables = inspector.get_table_names()
            except Exception:
                tables = []

            table_entries = []
            for table in tables:
                try:
                    cols = [c["name"] for c in inspector.get_columns(table)]
                except Exception:
                    cols = []
                table_entries.append(
                    {
                        "name": table,
                        "columns": cols,
                        "foreign_keys": self._introspect_foreign_keys(inspector, table),
                    }
                )

            db_entry["tables"] = table_entries

        return db_entry

    def _introspect_foreign_keys(self, inspector, table, schema=None):
        """Return this table's foreign keys in a compact, viewer-friendly shape.

        Powers the source ERD's relationship edges (VIS-1014). Best-effort:
        sources/dialects that don't expose FK metadata (or fail) yield an empty
        list rather than breaking the whole introspection.
        """
        try:
            raw = inspector.get_foreign_keys(table, schema=schema)
        except Exception:
            return []
        foreign_keys = []
        for fk in raw or []:
            columns = fk.get("constrained_columns") or []
            referred_table = fk.get("referred_table")
            if not columns or not referred_table:
                continue
            foreign_keys.append(
                {
                    "columns": columns,
                    "references_schema": fk.get("referred_schema"),
                    "references_table": referred_table,
                    "references_columns": fk.get("referred_columns") or [],
                }
            )
        return foreign_keys

    def get_sqlglot_dialect(self):
        from visivo.query.sqlglot_utils import get_sqlglot_dialect

        return get_sqlglot_dialect(self.get_dialect())

    def get_schema(self, table_names: List[str] = None) -> Dict[str, Any]:
        """
        Build SQLGlot schema for this source.

        Args:
            table_names: Optional list of table names to include. If None, includes all tables.

        Returns:
            Dictionary containing:
            - tables: Dict mapping table names to column info
            - sqlglot_schema: SQLGlot MappingSchema for query optimization
            - metadata: Additional metadata about the schema
        """
        try:
            # Use existing engine or create one
            engine = self.get_engine()
            inspector = inspect(engine)

            # Get SQLGlot dialect for this source
            sqlglot_dialect = self.get_sqlglot_dialect()

            # Initialize result structure. `scanned_schemas`/`errors` exist so a
            # zero-table answer can be told apart from a failed one — see the
            # note on _columns_by_table below.
            result = {
                "tables": {},
                "sqlglot_schema": MappingSchema(),
                "metadata": {
                    "source_dialect": sqlglot_dialect,
                    "database": self.database,
                    "schema": getattr(self, "db_schema", None),
                    "scanned_schemas": [],
                    "errors": [],
                    "total_tables": 0,
                    "total_columns": 0,
                },
            }
            errors = result["metadata"]["errors"]

            default_schema = None
            try:
                default_schema = inspector.default_schema_name
            except Exception as e:
                errors.append(f"could not resolve default schema: {self._concise_error(e)}")

            for schema in self._schemas_to_scan(inspector, errors):
                result["metadata"]["scanned_schemas"].append(schema)
                for base_name, columns_info in self._columns_by_table(
                    inspector, schema, errors
                ).items():
                    # Preserve the historical key shape: bare name in the
                    # default schema, `schema.table` anywhere else.
                    qualified = (
                        base_name
                        if schema is None or schema == default_schema
                        else f"{schema}.{base_name}"
                    )
                    if table_names is not None and not (
                        qualified in table_names or base_name in table_names
                    ):
                        continue

                    # A table that cannot be built must not take the source down
                    # with it. Before batching, per-table reflection swallowed
                    # this and skipped the table; letting it propagate here made
                    # one unmappable column fail the whole schema, which then
                    # blocked every downstream job — the opposite of the point.
                    try:
                        table_info = self._build_table_schema(
                            qualified, schema, columns_info, errors
                        )
                    except Exception as e:
                        errors.append(
                            f"could not build schema for {qualified}: {self._concise_error(e)}"
                        )
                        continue
                    if not table_info:
                        continue
                    result["tables"][qualified] = table_info

                    # Add to SQLGlot schema
                    columns_dict = {}
                    for col_name, col_info in table_info["columns"].items():
                        if "sqlglot_datatype" in col_info:
                            columns_dict[col_name] = col_info["sqlglot_datatype"]

                    if columns_dict:
                        # Base table name for SQLGlot to avoid nesting level issues
                        result["sqlglot_schema"].add_table(base_name, columns_dict)

            # Update metadata
            result["metadata"]["total_tables"] = len(result["tables"])
            result["metadata"]["total_columns"] = sum(
                len(table_info["columns"]) for table_info in result["tables"].values()
            )

            Logger.instance().debug(
                f"Built schema for source '{self.name}' with {result['metadata']['total_tables']} tables"
            )

            return result

        except Exception as e:
            login_failure = self._login_failure_message(e)
            message = login_failure or str(e)
            log = Logger.instance().debug if login_failure else Logger.instance().error
            log(f"Error building schema for source {self.name}: {message}")
            # Return minimal schema to avoid breaking downstream code. `errors`
            # is a list here as well as on the success path, so a caller has one
            # shape to check rather than two.
            return {
                "tables": {},
                "sqlglot_schema": MappingSchema(),
                "metadata": {
                    "error": message,
                    "errors": [message],
                    "scanned_schemas": [],
                    "total_tables": 0,
                    "total_columns": 0,
                },
            }

    @staticmethod
    def _concise_error(e) -> str:
        """The human-readable first line of a driver error.

        SQLAlchemy's exception text is the message followed by the entire
        failing statement and its parameters:

            (psycopg2.errors.InsufficientPrivilege) permission denied for table pg_collation
            [SQL: SELECT pg_catalog.pg_type.typname ... 40 more lines ...]
            [parameters: {...}]
            (Background on this error at: https://sqlalche.me/e/20/f405)

        Only the first line says what went wrong; the rest is reflection SQL
        the user did not write and cannot act on. Rendered in a sidebar rail,
        it buries the one useful sentence.
        """
        first_line = str(e).strip().splitlines()[0].strip() if str(e).strip() else repr(e)
        if len(first_line) > _MAX_ERROR_CHARS:
            first_line = first_line[: _MAX_ERROR_CHARS - 1].rstrip() + "…"
        return first_line

    def _schemas_to_scan(self, inspector, errors: List[str]) -> List[Optional[str]]:
        """Which schemas ``get_schema`` should walk.

        An explicit ``db_schema`` wins and is scanned alone. Otherwise every
        non-system schema is scanned, NOT just the connection's default.

        Scanning only the default is what made a Postgres source report "no
        tables" while sitting on a database that had them: the tables were in a
        named schema and ``public`` was genuinely empty, so a correct-looking
        zero came back. Enumerating schemas costs one round trip.
        """
        db_schema = getattr(self, "db_schema", None)
        if db_schema:
            return [db_schema]
        try:
            return [s for s in inspector.get_schema_names() if s.lower() not in self.SYSTEM_SCHEMAS]
        except Exception as e:
            # Fall back to the default schema rather than returning nothing —
            # but say so, so the caller can distinguish a narrow scan from a
            # complete one.
            errors.append(
                f"could not list schemas ({self._concise_error(e)}); "
                "scanned the default schema only"
            )
            return [None]

    def _columns_by_table(self, inspector, schema, errors: List[str]) -> Dict[str, Any]:
        """``{table_name: [column_info, ...]}`` for one schema.

        Prefers ``get_multi_columns`` — one round trip for the whole schema
        instead of one per table. Against a remote warehouse that is the
        difference between seconds and minutes: per-table reflection measured
        ~1.9s/table, so a 186-table schema took ~6 minutes and callers timed out
        long before it finished, leaving an empty schema that looked like an
        empty database.

        Falls back to per-table reflection when the batched call fails, because
        it is NOT universally available: SQLAlchemy's multi-column query joins
        ``pg_collation``/``pg_constraint``, and a locked-down server can deny
        those while still permitting ordinary per-table reflection. Batching
        without this fallback turns "slow" into "broken" on exactly those
        servers.
        """
        try:
            multi = inspector.get_multi_columns(schema=schema)
            return {table: cols for (_schema, table), cols in multi.items() if cols}
        except Exception as e:
            errors.append(
                f"batched column reflection unavailable for schema "
                f"{schema or 'default'} ({self._concise_error(e)}); "
                "fell back to per-table reflection"
            )

        columns: Dict[str, Any] = {}
        try:
            table_names = inspector.get_table_names(schema=schema)
        except Exception as e:
            errors.append(
                f"could not list tables in schema {schema or 'default'}: {self._concise_error(e)}"
            )
            return columns

        # Grouped by reason rather than reported per table. When an account
        # cannot reflect ANY table — the usual cause, one missing catalog
        # grant — a per-table message repeats the same sentence once per
        # table: 186 identical lines for one schema, which is unreadable
        # wherever it lands.
        failures: Dict[str, List[str]] = {}
        for table in table_names:
            try:
                cols = inspector.get_columns(table, schema=schema)
            except Exception as e:
                failures.setdefault(self._concise_error(e), []).append(table)
                continue
            if cols:
                columns[table] = cols

        for reason, failed_tables in failures.items():
            sample = ", ".join(failed_tables[:_MAX_SAMPLE_TABLES])
            extra = len(failed_tables) - _MAX_SAMPLE_TABLES
            if extra > 0:
                sample += f" and {extra} more"
            errors.append(
                f"could not reflect columns for {len(failed_tables)} table(s) in "
                f"{schema or 'default'} ({sample}): {reason}"
            )
        return columns

    def _get_available_tables_for_schema(
        self, inspector, table_names: List[str] = None
    ) -> List[str]:
        """Get list of tables to process for schema building."""
        try:
            if table_names:
                # Filter to only requested tables that exist
                all_tables = set()

                # Try to get tables from default schema
                try:
                    default_tables = inspector.get_table_names()
                    all_tables.update(default_tables)
                except Exception:
                    pass

                # Try to get tables from specified schema
                if hasattr(self, "db_schema") and self.db_schema:
                    try:
                        schema_tables = inspector.get_table_names(schema=self.db_schema)
                        all_tables.update([f"{self.db_schema}.{t}" for t in schema_tables])
                    except Exception:
                        pass

                # Return intersection of requested and available tables
                return [t for t in table_names if t in all_tables]

            else:
                # Get all available tables
                tables = []

                # Get tables from default schema
                try:
                    default_tables = inspector.get_table_names()
                    tables.extend(default_tables)
                except Exception:
                    pass

                # Get tables from specified schema if different
                if hasattr(self, "db_schema") and self.db_schema:
                    try:
                        schema_tables = inspector.get_table_names(schema=self.db_schema)
                        # Add schema-qualified names
                        tables.extend([f"{self.db_schema}.{t}" for t in schema_tables])
                    except Exception:
                        pass

                return list(set(tables))  # Remove duplicates

        except Exception as e:
            Logger.instance().debug(f"Error getting available tables: {e}")
            return []

    def _extract_table_schema(self, inspector, table_name: str) -> Optional[Dict[str, Any]]:
        """Extract schema information for a single table."""
        try:
            # Parse table name to handle schema qualification
            schema_name = None
            base_table_name = table_name

            if "." in table_name:
                schema_name, base_table_name = table_name.split(".", 1)
            elif hasattr(self, "db_schema") and self.db_schema:
                schema_name = self.db_schema

            # Get column information
            try:
                columns_info = inspector.get_columns(base_table_name, schema=schema_name)
            except Exception:
                # Try without schema if schema-qualified lookup fails
                columns_info = inspector.get_columns(base_table_name)

            return self._build_table_schema(table_name, schema_name, columns_info)

        except Exception as e:
            Logger.instance().debug(f"Error extracting schema for table {table_name}: {e}")
            return None

    def _build_table_schema(self, table_name, schema_name, columns_info, errors=None):
        """Turn reflected columns into this source's table-schema dict.

        Shared by the batched path in ``get_schema`` and the per-table
        ``_extract_table_schema`` so the two cannot drift — they differ only in
        how the columns were fetched, not in what is built from them.
        """
        if not columns_info:
            return None

        table_schema = {
            "columns": {},
            "metadata": {
                "table_name": table_name,
                "schema": schema_name,
                "column_count": len(columns_info),
            },
        }

        for col_info in columns_info:
            col_name = col_info["name"]
            col_type = col_info["type"]

            try:
                # The SQLGLOT dialect, not get_dialect(): the mapper passes this
                # straight to exp.DataType.build, and "postgresql" is not a
                # SQLGlot dialect ("postgres" is). Building with an unknown
                # dialect raises, which the except below turns into VARCHAR — so
                # every Postgres type that reached the mapper's string fallback
                # (jsonb, numeric(p,s), int[], enums) silently became VARCHAR.
                # postgresql is the only name VISIVO_TO_SQLGLOT_DIALECT remaps,
                # which is why no other source noticed.
                sqlglot_datatype = SqlglotTypeMapper.sqlalchemy_to_sqlglot_type(
                    col_type, dialect=self.get_sqlglot_dialect()
                )
                table_schema["columns"][col_name] = {
                    "type": str(col_type),
                    "nullable": col_info.get("nullable", True),
                    "default": col_info.get("default"),
                    "sqlglot_datatype": sqlglot_datatype,
                    "sqlglot_type_info": SqlglotTypeMapper.serialize_datatype(sqlglot_datatype),
                }
            except Exception as e:
                # A type the dialect could not map — SQLAlchemy hands back
                # NullType, whose str() raises "Can't generate DDL for
                # NullType()". Clickhouse does this for types the driver has no
                # mapping for.
                #
                # Keep the COLUMN rather than dropping it (or its table): the
                # name is still worth having for browsing and autocomplete, and
                # a table listed without one column beats a source listed
                # without the table. Only the sqlglot datatype is lost, so
                # query optimisation degrades for that column alone.
                if errors is not None:
                    errors.append(
                        f"{table_name}.{col_name}: unmapped column type "
                        f"({self._concise_error(e)})"
                    )
                table_schema["columns"][col_name] = {
                    "type": type(col_type).__name__,
                    "nullable": col_info.get("nullable", True),
                    "default": None,
                }

        return table_schema

    # --- Granular introspection methods ---

    SYSTEM_SCHEMAS: ClassVar[Set[str]] = {
        "information_schema",
        "pg_catalog",
        "pg_toast",
        "pg_temp_1",
        "sys",
        "performance_schema",
        "mysql",
    }

    def get_schemas(self, database_name: str) -> List[str]:
        """Return list of schema names, filtering system schemas."""
        with self.connect() as connection:
            dialect = connection.engine.dialect.name

            # Handle database context switching for MySQL/Snowflake
            if dialect.startswith(("mysql", "snowflake")):
                current_db = getattr(self, "database", None)
                if current_db and database_name != current_db:
                    connection.execute(text(f"USE {database_name}"))

            inspector = inspect(connection)
            schemas = inspector.get_schema_names()
            return [s for s in schemas if s.lower() not in self.SYSTEM_SCHEMAS]

    def get_tables(
        self, database_name: str, schema_name: Optional[str] = None
    ) -> List[Dict[str, str]]:
        """Return list of tables and views with type info."""
        with self.connect() as connection:
            dialect = connection.engine.dialect.name

            # Handle database context switching for MySQL/Snowflake
            if dialect.startswith(("mysql", "snowflake")):
                current_db = getattr(self, "database", None)
                if current_db and database_name != current_db:
                    connection.execute(text(f"USE {database_name}"))

            inspector = inspect(connection)
            tables = [
                {"name": t, "type": "table"} for t in inspector.get_table_names(schema=schema_name)
            ]
            views = [
                {"name": v, "type": "view"} for v in inspector.get_view_names(schema=schema_name)
            ]
            return sorted(tables + views, key=lambda x: x["name"])

    def get_columns(
        self, database_name: str, table_name: str, schema_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Return list of columns with type and nullable info."""
        with self.connect() as connection:
            dialect = connection.engine.dialect.name

            # Handle database context switching for MySQL/Snowflake
            if dialect.startswith(("mysql", "snowflake")):
                current_db = getattr(self, "database", None)
                if current_db and database_name != current_db:
                    connection.execute(text(f"USE {database_name}"))

            inspector = inspect(connection)
            columns = inspector.get_columns(table_name, schema=schema_name)
            return [
                {
                    "name": c["name"],
                    "type": str(c["type"]),
                    "nullable": c.get("nullable", True),
                    **({"default": str(c["default"])} if c.get("default") is not None else {}),
                }
                for c in columns
            ]

    def get_table_preview(
        self,
        database_name: str,
        table_name: str,
        schema_name: Optional[str] = None,
        limit: int = 100,
    ) -> Dict[str, Any]:
        """Return preview rows using existing read_sql() method."""
        # Clamp limit to valid range
        limit = min(max(limit, 1), 1000)

        # Build fully qualified table name
        if schema_name:
            full_table = f'"{schema_name}"."{table_name}"'
        else:
            full_table = f'"{table_name}"'

        # Reuse existing read_sql() which handles connection properly
        rows = self.read_sql(f"SELECT * FROM {full_table} LIMIT {limit}")
        columns = list(rows[0].keys()) if rows else []
        return {"columns": columns, "rows": rows, "row_count": len(rows)}
