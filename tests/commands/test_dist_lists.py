import os

import pytest

from visivo.commands.dist_lists import collect_dist_lists
from visivo.commands.utils import create_file_database
from visivo.server.flask_app import FlaskApp
from tests.factories.model_factories import (
    ChartFactory,
    DashboardFactory,
    DimensionFactory,
    InsightFactory,
    ItemFactory,
    MetricFactory,
    MysqlSourceFactory,
    ProjectFactory,
    RelationFactory,
    RowFactory,
    SourceFactory,
    SqlModelFactory,
    TableFactory,
)
from tests.support.utils import temp_folder

LIST_KEYS = [
    "sources",
    "models",
    "dimensions",
    "metrics",
    "relations",
    "insights",
    "inputs",
    "markdowns",
    "charts",
    "tables",
    "dashboards",
]


def _lineage_project(source):
    model_a = SqlModelFactory(
        name="model_a",
        source="ref(source)",
        metrics=[MetricFactory(name="revenue", expression="SUM(x)")],
        dimensions=[DimensionFactory(name="bucket", expression="x % 2")],
    )
    model_b = SqlModelFactory(name="model_b", source="ref(source)")
    insight = InsightFactory(name="insight", model=model_a)
    chart = ChartFactory(name="chart", insights=[insight])
    table = TableFactory(name="table", data="${ref(model_b)}")
    row = RowFactory(
        name="row",
        items=[
            ItemFactory(name="chart_item", chart=chart),
            ItemFactory(name="table_item", chart=None, table=table),
        ],
    )
    return ProjectFactory(
        sources=[source],
        models=[model_a, model_b],
        relations=[RelationFactory(name="a_to_b")],
        dashboards=[DashboardFactory(name="dashboard", rows=[row])],
    )


@pytest.fixture
def served(tmp_path):
    output_dir = str(tmp_path)
    source = SourceFactory(database=f"{output_dir}/test.sqlite")
    create_file_database(url=source.url(), output_dir=output_dir)
    project = _lineage_project(source)
    app = FlaskApp(output_dir, project, working_dir=output_dir)
    app.app.config["TESTING"] = True
    return project, app.app.test_client()


def _children_by_name(entries):
    return {entry["name"]: entry["child_item_names"] for entry in entries}


@pytest.mark.parametrize("list_key", LIST_KEYS)
def test_dist_lists_give_the_same_lineage_edges_as_the_server(served, list_key):
    project, client = served

    response = client.get(f"/api/{list_key}/")
    assert response.status_code == 200
    served_entries = response.get_json()[list_key]

    dist_entries = collect_dist_lists(project)[list_key]

    assert _children_by_name(dist_entries) == _children_by_name(served_entries)


def test_the_lineage_chain_reaches_from_source_to_dashboard(served):
    project, _ = served
    lists = collect_dist_lists(project)
    children = {key: _children_by_name(lists[key]) for key in LIST_KEYS}

    assert children["models"]["model_a"] == ["source"]
    assert children["insights"]["insight"] == ["model_a"]
    assert children["charts"]["chart"] == ["insight"]
    assert children["tables"]["table"] == ["model_b"]
    assert set(children["dashboards"]["dashboard"]) == {"chart", "table"}


def test_model_scoped_metrics_and_dimensions_name_their_model(served):
    project, _ = served
    lists = collect_dist_lists(project)

    [metric] = [m for m in lists["metrics"] if m["name"] == "revenue"]
    [dimension] = [d for d in lists["dimensions"] if d["name"] == "bucket"]
    assert metric["parentModel"] == "model_a"
    assert dimension["parentModel"] == "model_a"


def test_every_entry_is_published(served):
    project, _ = served
    lists = collect_dist_lists(project)

    statuses = {entry["status"] for entries in lists.values() for entry in entries}
    assert statuses == {"published"}


def test_a_source_ships_its_type_and_no_connection_details():
    project = ProjectFactory(sources=[MysqlSourceFactory(host="db.internal", username="svc")])

    [source] = collect_dist_lists(project)["sources"]

    assert source["config"] == {"type": "mysql"}
    assert "db.internal" not in str(source)
    assert "svc" not in str(source)


def test_a_tables_model_stays_inlined_for_template_dashboards(served):
    project, _ = served

    [table] = collect_dist_lists(project)["tables"]

    assert table["config"]["data"]["name"] == "model_b"
    assert table["child_item_names"] == ["model_b"]
