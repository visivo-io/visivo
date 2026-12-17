import time

import pytest
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from visivo.agent import references
from visivo.agent.runner import start
from visivo.agent.sessions import SessionManager, SessionState
from visivo.agent.tools import call
from visivo.server.managers.run_manager import RunManager
from visivo.server.managers.staged_manager import StagedManager

KNOWN = {("chart", "revenue_by_month_chart"), ("dashboard", "Sales Overview"), ("run", "r1")}


def exists(type_, name):
    return (type_, name) in KNOWN


class TestCheck:
    def test_a_link_alone_on_its_line_is_a_block(self):
        text = (
            "The drop starts in October.\n\n[Revenue](visivo:chart/revenue_by_month_chart)\n\nMore."
        )

        checked, refs = references.check(text, exists)

        assert checked == text
        assert refs == [{"type": "chart", "name": "revenue_by_month_chart", "block": True}]

    def test_a_link_in_a_sentence_is_inline(self):
        text = "See [Revenue](visivo:chart/revenue_by_month_chart) for the trend."

        _, refs = references.check(text, exists)

        assert refs == [{"type": "chart", "name": "revenue_by_month_chart", "block": False}]

    def test_a_link_on_its_own_line_inside_a_paragraph_is_inline(self):
        text = "Here it is:\n[Revenue](visivo:chart/revenue_by_month_chart)"

        _, refs = references.check(text, exists)

        assert refs[0]["block"] is False

    def test_an_unknown_object_becomes_its_label(self):
        checked, refs = references.check("Look at [Nope](visivo:chart/nope).", exists)

        assert checked == "Look at Nope."
        assert refs == []

    def test_an_image_of_an_object_becomes_a_link_to_it(self):
        checked, refs = references.check(
            "Here it is:\n\n![Sales](visivo:dashboard/Sales%20Overview)", exists
        )

        assert checked == "Here it is:\n\n[Sales](visivo:dashboard/Sales%20Overview)"
        assert refs == [{"type": "dashboard", "name": "Sales Overview", "block": True}]

    def test_an_image_of_an_unknown_object_leaves_no_stray_mark(self):
        checked, _ = references.check("![Gig Tracker](visivo:dashboard/gig_tracker)", exists)

        assert checked == "Gig Tracker"

    def test_an_unknown_type_becomes_its_label(self):
        checked, _ = references.check("[X](visivo:widget/revenue_by_month_chart)", exists)

        assert checked == "X"

    def test_names_are_url_decoded_and_written_back_encoded(self):
        checked, refs = references.check("[Sales](visivo:dashboard/Sales%20Overview)", exists)

        assert refs[0]["name"] == "Sales Overview"
        assert checked == "[Sales](visivo:dashboard/Sales%20Overview)"

    def test_a_run_link(self):
        _, refs = references.check("[the run](visivo:run/r1) passed.", exists)

        assert refs == [{"type": "run", "name": "r1", "block": False}]

    def test_links_in_code_are_left_alone(self):
        text = "Write `[x](visivo:chart/nope)` like this:\n\n```\n[y](visivo:chart/nope)\n```"

        checked, refs = references.check(text, exists)

        assert checked == text
        assert refs == []

    def test_a_block_after_a_code_span_is_still_found_at_the_right_place(self):
        text = "Use `[x](visivo:chart/nope)` to link.\n\n[Revenue](visivo:chart/revenue_by_month_chart)"

        _, refs = references.check(text, exists)

        assert refs == [{"type": "chart", "name": "revenue_by_month_chart", "block": True}]

    def test_a_bare_reference_alone_on_its_line_becomes_a_block_link(self):
        text = "I made one for you.\n\nvisivo:chart/revenue_by_month_chart\n"

        checked, refs = references.check(text, exists)

        assert checked == (
            "I made one for you.\n\n"
            "[revenue_by_month_chart](visivo:chart/revenue_by_month_chart)\n"
        )
        assert refs == [{"type": "chart", "name": "revenue_by_month_chart", "block": True}]

    def test_a_bare_reference_in_a_sentence_keeps_its_punctuation(self):
        checked, refs = references.check("See visivo:dashboard/Sales%20Overview.", exists)

        assert checked == "See [Sales Overview](visivo:dashboard/Sales%20Overview)."
        assert refs == [{"type": "dashboard", "name": "Sales Overview", "block": False}]

    def test_a_bare_reference_to_nothing_becomes_its_name(self):
        checked, refs = references.check("visivo:chart/nope", exists)

        assert checked == "nope"
        assert refs == []

    def test_bare_references_in_code_are_left_alone(self):
        text = "Write `visivo:chart/revenue_by_month_chart` in a link."

        assert references.check(text, exists) == (text, [])

    def test_ordinary_links_are_untouched(self):
        text = "See [the docs](https://docs.visivo.io)."

        assert references.check(text, exists) == (text, [])


class TestCheckTurn:
    def test_every_text_item_is_checked_and_refs_come_from_the_items(self):
        items = [
            {"kind": "text", "text": "Reading [Nope](visivo:chart/nope)."},
            {"kind": "action", "action": {"tool": "get_chart"}},
            {"kind": "text", "text": "[Revenue](visivo:chart/revenue_by_month_chart)"},
        ]

        answer, checked, refs = references.check_turn(
            "[Revenue](visivo:chart/revenue_by_month_chart)", items, exists
        )

        assert checked[0]["text"] == "Reading Nope."
        assert checked[1] == items[1]
        assert refs == [{"type": "chart", "name": "revenue_by_month_chart", "block": True}]
        assert answer == "[Revenue](visivo:chart/revenue_by_month_chart)"


@pytest.fixture
def sessions():
    manager = SessionManager.instance()
    manager._init()
    yield manager
    manager._init()


def _settle(manager, session_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        session = manager.get(session_id)
        if session and session.state not in (SessionState.QUEUED, SessionState.RUNNING):
            return session
        time.sleep(0.02)
    raise AssertionError("session never finished")


class TestASettledTurn:
    def _writes_then_links(self):
        turns = {"n": 0}

        def respond(messages, info: AgentInfo):
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[
                        TextPart("Writing it."),
                        ToolCallPart(
                            "write_markdown", {"config": {"name": "notes", "content": "# hi"}}
                        ),
                    ]
                )
            return ModelResponse(
                parts=[
                    TextPart(
                        "Done.\n\n[Notes](visivo:markdown/notes)\n\nNot [this](visivo:chart/gone)."
                    )
                ]
            )

        return FunctionModel(respond)

    def test_it_keeps_its_timeline_and_checked_links(self, integration_app, sessions):
        session = start(integration_app, "make it", self._writes_then_links(), sessions)
        _settle(sessions, session.id)

        turn = sessions.get(session.id).to_dict()["transcript"][-1]

        assert turn["text"] == "Done.\n\n[Notes](visivo:markdown/notes)\n\nNot this."
        said = [item for item in turn["items"] if item["kind"] != "run"]
        assert [item["kind"] for item in said] == ["text", "action", "text"]
        assert said[-1]["text"] == turn["text"]
        assert turn["refs"] == [{"type": "markdown", "name": "notes", "block": True}]


@pytest.fixture
def runs(integration_app):
    manager = RunManager.instance()
    manager._init()
    StagedManager.instance().clear()
    integration_app.run_manager = manager
    yield manager
    manager._init()
    StagedManager.instance().clear()


class TestRunTools:
    def test_get_run_records_the_run_it_read(self, integration_app, runs):
        from visivo.agent.actions import log

        run = runs.create(dag_filter="+orders+")
        mark = log().marker()

        call(integration_app, "get_run", {})

        [action] = log().since(mark)
        assert action["object"] == {"type": "run", "name": run.id}

    def test_a_run_link_resolves_against_the_run_manager(self, integration_app, runs):
        run = runs.create(dag_filter="+orders+")
        exists_here = references.exists_in(integration_app)

        assert exists_here("run", run.id)
        assert not exists_here("run", "no-such-run")
