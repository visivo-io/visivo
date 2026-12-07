"""The Conversations page: what a listed conversation carries and how the list is ordered."""

import time
from datetime import datetime, timedelta

import pytest
from pydantic_ai.messages import ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from visivo.agent.sessions import SessionManager, SessionState, clean_started_on, title_from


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


TITLE_CASES = [
    ("Build me a revenue dashboard", "Build me a revenue dashboard"),
    ("  spaced   out\tprompt  ", "spaced out prompt"),
    ("\n\nfirst line\nsecond line", "first line"),
    (
        "Make a chart of monthly revenue by region and then add it to the sales dashboard",
        "Make a chart of monthly revenue by region and then add it…",
    ),
    ("x" * 80, "x" * 60 + "…"),
    ("   \n  ", None),
    ("📈 chart the 📉 drops", "📈 chart the 📉 drops"),
]


class TestTitles:
    @pytest.mark.parametrize("prompt,title", TITLE_CASES)
    def test_the_first_message_gives_the_title(self, prompt, title):
        assert title_from(prompt) == title

    def test_a_new_conversation_has_one(self, sessions):
        assert sessions.create("Chart revenue").to_dict()["title"] == "Chart revenue"

    def test_a_later_turn_keeps_it(self, sessions):
        session = sessions.create("Chart revenue")
        sessions.add_turn(session.id, "and costs")

        assert session.title == "Chart revenue"


class TestRenaming:
    def test_it_renames(self, integration_client, sessions):
        session = sessions.create("old")

        response = integration_client.patch(
            f"/api/projects/p/agent/{session.id}/", json={"title": "  New   name "}
        )

        assert response.status_code == 200
        assert response.get_json()["title"] == "New name"
        assert "transcript" not in response.get_json()

    def test_an_empty_title_is_refused(self, integration_client, sessions):
        session = sessions.create("old")

        response = integration_client.patch(f"/api/agent/{session.id}/", json={"title": "  "})

        assert response.status_code == 400
        assert session.title == "old"

    def test_an_unknown_conversation_is_a_404(self, integration_client):
        response = integration_client.patch("/api/agent/nope/", json={"title": "x"})

        assert response.status_code == 404

    def test_it_does_not_count_as_activity(self, integration_client, sessions):
        session = sessions.create("old")
        before = session.updated_at

        integration_client.patch(f"/api/agent/{session.id}/", json={"title": "new"})

        assert session.updated_at == before


class TestDeleting:
    def test_it_is_gone_from_the_list_and_its_url(self, integration_client, sessions):
        session = sessions.create("bye")

        response = integration_client.delete(f"/api/projects/p/agent/{session.id}/")

        assert response.status_code == 204
        assert sessions.list() == []
        assert integration_client.get(f"/api/agent/{session.id}/").status_code == 404

    def test_deleting_twice_is_a_404(self, integration_client, sessions):
        session = sessions.create("bye")
        integration_client.delete(f"/api/agent/{session.id}/")

        assert integration_client.delete(f"/api/agent/{session.id}/").status_code == 404

    def test_a_running_turn_is_stopped_first(self, sessions):
        session = sessions.create("bye")
        stopped = []
        sessions.attach_cancel(session.id, lambda: stopped.append(True))
        sessions.set_state(session.id, SessionState.RUNNING)

        sessions.delete(session.id)

        assert stopped == [True]
        assert sessions.get(session.id) is None

    def test_a_late_report_from_its_turn_is_dropped(self, sessions):
        session = sessions.create("bye")
        sessions.delete(session.id)

        sessions.remember(session.id, [], "late answer")
        sessions.progress(session.id, text="late")

        assert sessions.get(session.id) is None


class TestSearchAndPaging:
    def _three(self, sessions):
        made = []
        for offset, prompt in enumerate(["Revenue chart", "Costs model", "Churn dashboard"]):
            session = sessions.create(prompt)
            session.updated_at = datetime(2026, 1, 1) + timedelta(minutes=offset)
            made.append(session)
        return made

    def _get(self, client, **params):
        return client.get("/api/projects/p/agent/", query_string=params).get_json()

    def test_a_query_matches_the_title(self, integration_client, sessions):
        revenue, _, _ = self._three(sessions)

        body = self._get(integration_client, q="REVENUE")

        assert [s["id"] for s in body["sessions"]] == [revenue.id]

    def test_a_query_matches_a_later_message(self, integration_client, sessions):
        _, costs, _ = self._three(sessions)
        sessions.add_turn(costs.id, "now split it by region")
        sessions.set_state(costs.id, SessionState.SUCCEEDED)

        body = self._get(integration_client, q="by region")

        assert [s["id"] for s in body["sessions"]] == [costs.id]

    def test_the_agents_words_do_not_match(self, integration_client, sessions):
        _, costs, _ = self._three(sessions)
        sessions.remember(costs.id, [], "I used a secret word: platypus")

        assert self._get(integration_client, q="platypus")["sessions"] == []

    def test_no_match_is_an_empty_list(self, integration_client, sessions):
        self._three(sessions)

        assert self._get(integration_client, q="nothing like it") == {
            "sessions": [],
            "next_cursor": None,
        }

    def test_pages_return_every_conversation_once(self, integration_client, sessions):
        revenue, costs, churn = self._three(sessions)

        first = self._get(integration_client, limit=2)
        second = self._get(integration_client, limit=2, cursor=first["next_cursor"])

        assert [s["id"] for s in first["sessions"]] == [churn.id, costs.id]
        assert [s["id"] for s in second["sessions"]] == [revenue.id]
        assert second["next_cursor"] is None

    def test_a_bad_cursor_or_limit_falls_back(self, integration_client, sessions):
        self._three(sessions)

        body = self._get(integration_client, limit="lots", cursor="not-a-cursor")

        assert len(body["sessions"]) == 3
