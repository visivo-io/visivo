"""A metric or dimension defined inside a model is part of that model's draft.
Every writer (the editor's route, the agent's tool, a rename) changes the model,
so the model editor and the field editor read the same copy."""

import pytest

from visivo.agent.tools import call
from visivo.server.managers.object_manager import ObjectStatus
from visivo.server.rename_service import rename_object

MODEL = {"sql": "select 1 as amount", "source": "ref(source)"}


def _post(client, segment, name, body):
    return client.post(f"/api/{segment}/{name}/", json=body)


@pytest.fixture
def client(integration_client):
    body = {**MODEL, "metrics": [{"name": "total", "expression": "sum(amount)"}]}
    assert _post(integration_client, "models", "orders", body).status_code == 201
    return integration_client


def _model_fields(client, key="metrics"):
    model = client.get("/api/models/orders/").get_json()
    return {f["name"]: f["expression"] for f in model["config"].get(key) or []}


@pytest.mark.parametrize("segment", ["metrics", "dimensions"])
def test_an_edit_from_the_field_editor_reaches_the_model(client, integration_app, segment):
    expression = "sum(amount) * 2" if segment == "metrics" else "amount * 2"
    body = {"expression": expression, "parentModel": "orders"}

    assert _post(client, segment, "edited", body).status_code in (200, 201)

    assert _model_fields(client, segment)["edited"] == expression
    manager = getattr(integration_app, f"{segment[:-1]}_manager")
    assert "edited" not in manager.cached_objects
    assert manager.get("edited")._parent_name == "orders"


def test_an_existing_field_is_replaced_in_place(client):
    _post(client, "metrics", "total", {"expression": "sum(amount) + 1", "parentModel": "orders"})

    assert _model_fields(client) == {"total": "sum(amount) + 1"}


def test_the_agent_tool_writes_the_same_model(client, integration_app):
    config = {"name": "total", "expression": "max(amount)", "model": "orders"}

    call(integration_app, "write_metric", {"config": config})

    assert _model_fields(client) == {"total": "max(amount)"}


def test_the_field_list_and_get_show_the_draft(client):
    _post(client, "metrics", "total", {"expression": "min(amount)", "parentModel": "orders"})

    listed = client.get("/api/metrics/").get_json()["metrics"]
    got = client.get("/api/metrics/total/").get_json()

    assert [m["config"]["expression"] for m in listed if m["name"] == "total"] == ["min(amount)"]
    assert got["config"]["expression"] == "min(amount)"
    assert got["parentModel"] == "orders"


def test_delete_removes_the_field_from_the_model(client, integration_app):
    assert client.delete("/api/metrics/total/").status_code == 200

    assert _model_fields(client) == {}
    assert integration_app.metric_manager.get("total") is None


def test_rename_renames_the_field_inside_the_model(client, integration_app):
    rename_object(integration_app, type_key="metrics", old_name="total", new_name="grand_total")

    assert _model_fields(client) == {"grand_total": "sum(amount)"}
    assert integration_app.metric_manager.renames == {}


def test_a_missing_parent_model_is_refused(integration_client):
    response = _post(
        integration_client, "metrics", "orphan", {"expression": "sum(1)", "parentModel": "ghost"}
    )

    assert response.status_code == 400
    assert response.get_json() == {"error": "Model 'ghost' does not exist."}


def test_a_field_on_a_new_model_is_new(client, integration_app):
    assert integration_app.metric_manager.get_status("total") == ObjectStatus.NEW
