"""The Conversations page: what a listed conversation carries and how the list is ordered."""

import time
from datetime import datetime, timedelta

import pytest
from pydantic_ai.messages import ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from visivo.agent.sessions import SessionManager, SessionState, clean_started_on


@pytest.fixture(autouse=True)
def sessions():
    manager = SessionManager.instance()
    manager._init()
    yield manager
    manager._init()


@pytest.fixture
def answering(monkeypatch):
    def respond(messages, info: AgentInfo):
        return ModelResponse(parts=[TextPart("ok")])

    monkeypatch.setattr(
        "visivo.server.views.agent_views.resolve",
        lambda requested=None, host=None: (FunctionModel(respond), {}, "own_key"),
    )


def _settle(manager, session_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        session = manager.get(session_id)
        if session and session.state not in (SessionState.QUEUED, SessionState.RUNNING):
            return session
        time.sleep(0.02)
    raise AssertionError("session never finished")


class TestStartedOn:
    def test_it_keeps_the_known_keys_only(self):
        assert clean_started_on(
            {"type": "chart", "name": "revenue", "label": "Revenue", "secret": "x"}
        ) == {"type": "chart", "name": "revenue", "label": "Revenue"}

    def test_it_drops_values_that_are_not_text(self):
        assert clean_started_on({"type": 3, "name": " ", "label": "Explorer"}) == {
            "label": "Explorer"
        }

    def test_it_is_none_for_anything_else(self):
        assert clean_started_on("Explorer") is None
        assert clean_started_on({}) is None
        assert clean_started_on(None) is None

    def test_long_values_are_cut(self):
        assert len(clean_started_on({"name": "x" * 500})["name"]) == 200


class TestTheListedShape:
    def test_a_new_conversation_records_where_it_started(
        self, integration_client, sessions, answering
    ):
        body = integration_client.post(
            "/api/projects/p/agent/",
            json={"prompt": "hi", "started_on": {"type": "dashboard", "name": "Sales"}},
        ).get_json()
        _settle(sessions, body["id"])

        [listed] = integration_client.get("/api/projects/p/agent/").get_json()["sessions"]

        assert listed["started_on"] == {"type": "dashboard", "name": "Sales"}
        assert listed["owner"] is None
        assert "title" in listed

    def test_a_later_turn_does_not_move_where_it_started(
        self, integration_client, sessions, answering
    ):
        first = integration_client.post(
            "/api/projects/p/agent/",
            json={"prompt": "hi", "started_on": {"label": "Explorer"}},
        ).get_json()
        _settle(sessions, first["id"])

        integration_client.post(
            "/api/projects/p/agent/",
            json={"prompt": "more", "session_id": first["id"], "started_on": {"label": "Other"}},
        )
        _settle(sessions, first["id"])

        assert sessions.get(first["id"]).started_on == {"label": "Explorer"}


class TestOrder:
    def test_the_most_recently_active_conversation_is_first(self, sessions):
        older = sessions.create("older")
        newer = sessions.create("newer")
        older.updated_at = datetime.now() + timedelta(seconds=5)

        assert [s["id"] for s in sessions.list()] == [older.id, newer.id]
