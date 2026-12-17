"""One classifier for DuckDB type spellings, shared by the profiler and the
shape cards."""

import pytest

from visivo.server.services.column_types import column_kind, is_numeric


class TestColumnKind:
    @pytest.mark.parametrize(
        "spelling, kind",
        [
            ("INTEGER", "integer"),
            ("INT", "integer"),
            ("BIGINT", "integer"),
            ("SMALLINT", "integer"),
            ("TINYINT", "integer"),
            ("HUGEINT", "integer"),
            ("UBIGINT", "integer"),
            ("UINTEGER", "integer"),
            ("USMALLINT", "integer"),
            ("UTINYINT", "integer"),
            ("DECIMAL(18,3)", "float"),
            ("NUMERIC", "float"),
            ("DOUBLE", "float"),
            ("FLOAT", "float"),
            ("REAL", "float"),
            ("VARCHAR", "text"),
            ("TEXT", "text"),
            ("STRING", "text"),
            ("BOOLEAN", "boolean"),
            ("BOOL", "boolean"),
            ("TIMESTAMP", "time"),
            ("TIMESTAMP WITH TIME ZONE", "time"),
            ("TIMESTAMPTZ", "time"),
            ("TIMESTAMP_NS", "time"),
            ("DATETIME", "time"),
            ("DATE", "time"),
            ("TIME", "time"),
            ("UUID", "other"),
            ("BLOB", "other"),
            ("INTERVAL", "other"),
            ("VARCHAR[]", "other"),
            ("STRUCT(a INTEGER)", "other"),
            ("MAP(VARCHAR, INTEGER)", "other"),
        ],
    )
    def test_duckdb_spellings(self, spelling, kind):
        assert column_kind(spelling) == kind
        assert column_kind(spelling.lower()) == kind

    def test_unparseable_types_are_other(self):
        assert column_kind(None) == "other"
        assert column_kind("") == "other"
        assert column_kind("NOT A TYPE AT ALL (") == "other"

    def test_is_numeric(self):
        assert is_numeric("HUGEINT") and is_numeric("DECIMAL(2,1)")
        assert not is_numeric("VARCHAR") and not is_numeric("BOOLEAN")
