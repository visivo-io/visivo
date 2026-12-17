import datetime
import json
import time
from decimal import Decimal
from uuid import UUID

import numpy as np
import pytest
from flask import Flask, jsonify

from tests.factories.model_factories import DuckdbSourceFactory, ProjectFactory
from visivo.jobs.run_model_data_job import execute_and_get_result
from visivo.query.json_values import dumps, json_safe
from visivo.server.flask_app import FlaskApp
from visivo.server.json_provider import DriverValueJSONProvider

DATE = datetime.date(2026, 6, 1)

CASES = [
    (DATE, "2026-06-01"),
    (datetime.datetime(2026, 6, 1, 12, 30), "2026-06-01T12:30:00"),
    (datetime.time(12, 30), "12:30:00"),
    (datetime.timedelta(days=1, seconds=5), "1 day, 0:00:05"),
    (Decimal("1.50"), 1.5),
    (Decimal("12345678901234567890"), 12345678901234567890),
    (Decimal("NaN"), None),
    (float("nan"), None),
    (float("-inf"), None),
    (UUID(int=1), "00000000-0000-0000-0000-000000000001"),
    (b"\xab", "qw=="),
    (np.int64(3), 3),
    (np.array([1, 2]), [1, 2]),
    ([DATE, {"a": (DATE,)}], ["2026-06-01", {"a": ["2026-06-01"]}]),
    ({DATE: 1}, {"2026-06-01": 1}),
    ({1: "a", None: "b"}, {"1": "a", "null": "b"}),
]


def _strict_loads(text):
    def refuse(constant):
        raise AssertionError(f"{constant} is not JSON")

    return json.loads(text, parse_constant=refuse)


@pytest.mark.parametrize("value, expected", CASES, ids=lambda v: repr(v)[:30])
def test_every_encoder_agrees(value, expected):
    app = Flask(__name__)
    app.json = DriverValueJSONProvider(app)
    with app.app_context():
        flask_text = jsonify({"v": value}).get_data(as_text=True)

    assert json_safe(value) == expected
    assert _strict_loads(dumps({"v": value})) == {"v": expected}
    assert _strict_loads(flask_text) == {"v": expected}


DUCKDB_EXPRESSIONS = [
    "DATE '2026-01-02'",
    "TIMESTAMP '2026-01-02 03:04:05'",
    "TIMESTAMPTZ '2026-01-02 03:04:05+00'",
    "TIME '03:04:05'",
    "INTERVAL 1 DAY",
    "1.50::DECIMAL(10,2)",
    "uuid()",
    "'\\xAB'::BLOB",
    "'nan'::DOUBLE",
    "'inf'::DOUBLE",
    "[DATE '2026-01-02']",
    "{'a': DATE '2026-01-02'}",
    "MAP{DATE '2026-01-02': 1}",
    "170141183460469231731687303715884105727::HUGEINT",
    "'101'::BIT",
    "NULL",
]


@pytest.mark.parametrize("expression", DUCKDB_EXPRESSIONS)
def test_every_duckdb_type_survives_the_trip(expression):
    source = DuckdbSourceFactory(database=":memory:")
    result = execute_and_get_result(source, f"SELECT {expression} AS v")
    assert list(_strict_loads(dumps(result))["rows"][0]) == ["v"]


def test_the_server_returns_every_duckdb_type(tmp_path):
    source = DuckdbSourceFactory(database=":memory:")
    project = ProjectFactory(sources=[source], dashboards=[])
    client = FlaskApp(str(tmp_path), project, working_dir=str(tmp_path)).app.test_client()
    columns = ", ".join(f"{e} AS c{i}" for i, e in enumerate(DUCKDB_EXPRESSIONS))

    started = client.post(
        "/api/model-query-jobs/", json={"source_name": source.name, "sql": f"SELECT {columns}"}
    )
    url = f"/api/model-query-jobs/{started.get_json()['job_id']}/"
    deadline = time.monotonic() + 10
    while (response := client.get(url)).get_json().get("status") in ("queued", "running"):
        assert time.monotonic() < deadline
        time.sleep(0.02)

    body = _strict_loads(response.get_data(as_text=True))
    assert body["status"] == "completed", body
    row = body["result"]["rows"][0]
    assert row["c0"] == "2026-01-02"
    assert row["c10"] == ["2026-01-02"]
    assert row["c12"] == {"2026-01-02": 1}
