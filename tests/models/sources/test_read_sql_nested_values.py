import datetime
from unittest import mock

from visivo.models.sources.redshift_source import RedshiftSource
from visivo.models.sources.sqlite_source import SqliteSource

NESTED = [datetime.date(2026, 1, 2)]


def test_sqlalchemy_array_of_dates():
    source = SqliteSource(name="s", type="sqlite", database=":memory:")
    connection = mock.MagicMock()
    result = connection.__enter__.return_value.execute.return_value
    result.keys.return_value = ["days"]
    result.fetchall.return_value = [(NESTED,)]
    with mock.patch.object(SqliteSource, "connect", return_value=connection):
        assert source.read_sql("select days") == [{"days": '["2026-01-02"]'}]


def test_redshift_array_of_dates():
    source = RedshiftSource(name="r", type="redshift", host="h", database="d")
    connection = mock.MagicMock()
    cursor = connection.__enter__.return_value.cursor.return_value
    cursor.description = [("days",)]
    cursor.fetchall.return_value = [(NESTED,)]
    with mock.patch.object(RedshiftSource, "connect", return_value=connection):
        assert source.read_sql("select days") == [{"days": '["2026-01-02"]'}]
