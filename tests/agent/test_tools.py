"""The tool registry (VIS-1333).

Two properties carry the weight, and both are about what an agent CANNOT do.
A registry that lists tools by hand drifts from the object model the moment
someone adds a type; a registry whose writes reach the filesystem makes an
autonomous loop something you cannot safely ship.
"""

import os

import pytest

from visivo.agent.tools import SPECIAL_TOOL_NAMES, TOOLS, ToolError, call, tool_names
from visivo.server.rename_service import TYPE_TO_MANAGER


class TestItIsARegistryNotAList:
    """Adding a Visivo object type must require no change to tools.py."""

    def test_every_type_gets_every_verb(self):
        for type_key in TYPE_TO_MANAGER:
            singular = type_key[:-1]
            for expected in (
                f"list_{type_key}",
                f"get_{singular}",
                f"write_{singular}",
                f"validate_{singular}",
            ):
                assert expected in TOOLS, expected

    def test_it_covers_the_type_map_and_nothing_it_invented(self):
        """The map is the source; a tool for a type that is not in it would be
        a hand-written one that nothing keeps in step."""
        typed = {
            n for n in tool_names() if not n.startswith("list_") and n not in SPECIAL_TOOL_NAMES
        }
        singulars = {k[:-1] for k in TYPE_TO_MANAGER}

        for name in typed:
            assert name.split("_", 1)[1] in singulars, name

    def test_a_new_type_needs_no_edit_here(self, monkeypatch):
        """The real test of the claim: add a type to the map, rebuild, and the
        four tools exist without touching this module."""
        from visivo.agent import tools as tools_module

        monkeypatch.setitem(TYPE_TO_MANAGER, "widgets", "widget_manager")
        rebuilt = tools_module._generated_tools()

        assert {"list_widgets", "get_widget", "write_widget", "validate_widget"} <= set(rebuilt)


class TestSourceCredentials:
    def test_writing_back_a_read_source_does_not_stage_the_mask(
        self, integration_app, output_dir, monkeypatch
    ):
        """`get_source` serves the masked password; writing that config back
        must keep the real credential, not commit `**********`."""
        monkeypatch.setenv("AGENT_DB_PASSWORD", "unset")
        monkeypatch.delenv("AGENT_DB_PASSWORD")
        config = {
            "name": "agent-db",
            "type": "postgresql",
            "host": "localhost",
            "database": "analytics",
            "username": "svc",
            "password": "hunter2",
        }
        call(integration_app, "write_source", {"config": config})

        echoed = call(integration_app, "get_source", {"name": "agent-db"})
        echoed["host"] = "db.internal"
        call(integration_app, "write_source", {"config": echoed})

        cached = integration_app.source_manager.cached_objects["agent-db"]
        assert cached.model_dump(mode="json")["password"] == "${env.AGENT_DB_PASSWORD}"
        assert os.environ["AGENT_DB_PASSWORD"] == "hunter2"
        with open(os.path.join(output_dir, ".env")) as env_file:
            assert "AGENT_DB_PASSWORD" in env_file.read()


class TestNothingReachesTheFilesystem:
    """Every write lands in the draft tier. `commit` is deliberately absent —
    promotion stays a human action, and turning drafts into files is
    ProjectWriter's job at commit time."""

    def test_there_is_no_commit_tool(self):
        assert not [n for n in tool_names() if "commit" in n]

    def test_nor_any_tool_that_writes_or_runs_the_project(self):
        forbidden = ("write_file", "delete_file", "deploy", "dist", "serve")
        assert not [n for n in tool_names() if any(f in n for f in forbidden)]

    def test_a_write_lands_in_the_draft_tier(self, integration_app):
        call(
            integration_app,
            "write_markdown",
            {"config": {"name": "agent-note", "content": "# hello"}},
        )

        assert "agent-note" in integration_app.markdown_manager.cached_objects

    def test_and_leaves_the_project_file_untouched(self, integration_app, output_dir):
        """Byte-identical: an agent edit is a draft, and a draft is not a file."""
        before = _project_files(output_dir)

        call(
            integration_app,
            "write_markdown",
            {"config": {"name": "agent-note", "content": "# hello"}},
        )

        assert _project_files(output_dir) == before

    def test_a_project_file_written_in_a_sibling_folder_is_not_ours(self, output_dir):
        """Parallel test workers share the parent temp directory."""
        before = _project_files(output_dir)
        sibling = os.path.join(os.path.dirname(os.path.abspath(output_dir)), "sibling-worker")
        os.makedirs(sibling, exist_ok=True)
        stray = os.path.join(sibling, "project.visivo.yml")
        try:
            with open(stray, "w") as handle:
                handle.write("name: other\n")

            assert _project_files(output_dir) == before
        finally:
            os.remove(stray)
            os.rmdir(sibling)


class TestReading:
    def test_list_returns_the_published_objects(self, integration_app):
        listed = call(integration_app, "list_sources", {})

        assert [s["name"] for s in listed] == [
            s.name for s in integration_app.source_manager.get_all_objects_list()
        ]

    def test_get_reads_one_by_name(self, integration_app):
        source = integration_app.source_manager.get_all_objects_list()[0]

        assert call(integration_app, "get_source", {"name": source.name})["name"] == source.name

    def test_a_name_that_does_not_exist_says_so(self, integration_app):
        with pytest.raises(ToolError, match="No source named 'nope'"):
            call(integration_app, "get_source", {"name": "nope"})

    def test_a_written_draft_reads_back(self, integration_app):
        """An agent should see its own edit, the way the editor does."""
        call(
            integration_app,
            "write_markdown",
            {"config": {"name": "agent-note", "content": "# hello"}},
        )

        assert call(integration_app, "get_markdown", {"name": "agent-note"})["content"] == "# hello"


class TestInlineMetricsAndDimensions:
    """Metrics and dimensions written inside a model belong in the list tools,
    tagged with the model, or an agent that just wrote them cannot find them."""

    @pytest.fixture
    def app_with_inline(self, output_dir):
        from tests.factories.model_factories import (
            DimensionFactory,
            MetricFactory,
            ProjectFactory,
            SourceFactory,
            SqlModelFactory,
        )
        from visivo.commands.utils import create_file_database
        from visivo.server.flask_app import FlaskApp

        abs_output_dir = os.path.abspath(output_dir)
        source = SourceFactory(database=f"{abs_output_dir}/test.sqlite")
        model = SqlModelFactory(
            name="orders",
            metrics=[MetricFactory(name="revenue")],
            dimensions=[DimensionFactory(name="order_month")],
        )
        project = ProjectFactory(
            sources=[source],
            models=[model],
            metrics=[MetricFactory(name="global_total", expression="SUM(${ref(orders).x})")],
        )
        create_file_database(url=source.url(), output_dir=abs_output_dir)
        return FlaskApp(abs_output_dir, project, working_dir=abs_output_dir)

    def _write_model(self, app, metrics, dimensions):
        config = {
            "name": "agent_orders",
            "sql": "select 1 as amount",
            "source": "ref(source)",
            "metrics": metrics,
            "dimensions": dimensions,
        }
        call(app, "write_model", {"config": config})

    def test_a_written_models_children_are_listed_with_the_model(self, integration_app):
        self._write_model(
            integration_app,
            [{"name": "total_amount", "expression": "SUM(amount)"}],
            [{"name": "amount_band", "expression": "amount > 0"}],
        )

        metrics = call(integration_app, "list_metrics", {})
        dimensions = call(integration_app, "list_dimensions", {})

        assert [(m["name"], m["model"]) for m in metrics] == [("total_amount", "agent_orders")]
        assert [(d["name"], d["model"]) for d in dimensions] == [("amount_band", "agent_orders")]

    def test_published_inline_children_carry_their_model(self, app_with_inline):
        metrics = {m["name"]: m for m in call(app_with_inline, "list_metrics", {})}
        dimensions = call(app_with_inline, "list_dimensions", {})

        assert metrics["revenue"]["model"] == "orders"
        assert "model" not in metrics["global_total"]
        assert [(d["name"], d["model"]) for d in dimensions] == [("order_month", "orders")]

    def test_a_draft_model_replaces_its_published_children(self, app_with_inline):
        orders = app_with_inline.model_manager.get("orders")
        config = orders.model_dump(exclude_none=True, mode="json")
        config["metrics"] = [{"name": "order_count", "expression": "COUNT(*)"}]
        config["dimensions"] = []
        call(app_with_inline, "write_model", {"config": config})

        names = sorted(m["name"] for m in call(app_with_inline, "list_metrics", {}))

        assert names == ["global_total", "order_count"]
        assert call(app_with_inline, "list_dimensions", {}) == []

    def test_a_deleted_metric_is_not_listed(self, app_with_inline):
        app_with_inline.metric_manager.mark_for_deletion("global_total")

        names = [m["name"] for m in call(app_with_inline, "list_metrics", {})]

        assert names == ["revenue"]


@pytest.mark.parametrize("type_key", sorted(TYPE_TO_MANAGER))
def test_no_list_tool_returns_an_object_marked_for_deletion(integration_app, type_key):
    manager = getattr(integration_app, TYPE_TO_MANAGER[type_key])
    manager._cached_objects["marked_for_deletion"] = None

    listed = call(integration_app, f"list_{type_key}", {})

    assert None not in listed


class TestValidating:
    def test_a_good_config_validates_without_saving(self, integration_app):
        result = call(
            integration_app,
            "validate_markdown",
            {"config": {"name": "unsaved", "content": "# hi"}},
        )

        assert result == {"valid": True}
        assert "unsaved" not in integration_app.markdown_manager.cached_objects

    def test_literal_template_syntax_validates_with_a_warning(self, integration_app):
        result = call(
            integration_app,
            "validate_markdown",
            {"config": {"name": "unsaved", "content": "Total ${ref(orders).total}"}},
        )

        assert result["valid"] is True
        assert "render literally" in result["warnings"][0]

    def test_a_bad_one_reports_rather_than_raises(self, integration_app):
        """The agent can act on a reason; it cannot act on a traceback."""
        result = call(integration_app, "validate_markdown", {"config": {"name": "bad"}})

        assert result["valid"] is False
        assert result["error"]

    def test_write_refuses_a_config_that_does_not_validate(self, integration_app):
        with pytest.raises(ToolError, match="Invalid markdown"):
            call(integration_app, "write_markdown", {"config": {"name": "bad"}})

        assert "bad" not in integration_app.markdown_manager.cached_objects

    def test_write_refuses_a_config_with_no_name(self, integration_app):
        with pytest.raises(ToolError, match="must carry a 'name'"):
            call(integration_app, "write_markdown", {"config": {"content": "# hi"}})


class TestNamesAreUniqueAcrossTypes:
    """In eval rounds b14, b16 and b17 the agent named each chart after the
    insight it wraps. The draft tier took both, every ref to the name became
    ambiguous, the background run failed, and the dashboard's charts spun
    forever while the agent called it ready."""

    INSIGHT = {"name": "trips_by_day", "props": {"type": "bar", "x": "?{ 1 }", "y": "?{ 2 }"}}
    CHART = {"name": "trips_by_day", "insights": ["${ref(trips_by_day)}"]}

    def test_a_chart_named_after_its_insight_is_refused(self, integration_app):
        call(integration_app, "write_insight", {"config": self.INSIGHT})

        with pytest.raises(ToolError, match="already the name of an insight") as raised:
            call(integration_app, "write_chart", {"config": self.CHART})

        assert "'trips_by_day_chart'" in str(raised.value)
        assert "trips_by_day" not in integration_app.chart_manager.cached_objects

    def test_validate_reports_the_clash(self, integration_app):
        call(integration_app, "write_insight", {"config": self.INSIGHT})

        result = call(integration_app, "validate_chart", {"config": self.CHART})

        assert result["valid"] is False and "names are unique" in result["error"].lower()

    def test_a_chart_name_held_by_a_markdown_reads_with_a(self, integration_app):
        call(integration_app, "write_markdown", {"config": {"name": "notes", "content": "# hi"}})
        chart = {"name": "notes", "insights": []}
        with pytest.raises(ToolError, match="already the name of a markdown"):
            call(integration_app, "write_chart", {"config": chart})

    def test_rewriting_the_same_object_and_a_fresh_name_pass(self, integration_app):
        call(integration_app, "write_insight", {"config": self.INSIGHT})
        assert call(integration_app, "write_insight", {"config": self.INSIGHT})["status"] == "draft"

        chart = {"name": "trips_by_day_chart", "insights": ["${ref(trips_by_day)}"]}
        assert call(integration_app, "write_chart", {"config": chart})["status"] == "draft"
        validated = call(integration_app, "validate_chart", {"config": chart})
        assert validated["valid"] is True
        assert (
            validated["warnings"]
            == call(integration_app, "write_chart", {"config": chart})["warnings"]
        )


class TestAFilterThatDoesNotParseIsRefused:
    """VIS-1635: `IN ${ref(regions).values}` without parentheses built, and the
    whole filter was left out of the query. Every writer refuses it now."""

    INPUT = {"name": "regions", "type": "multi-select", "options": ["North", "South"]}
    FILTER = "${ref(sales).region} IN ${ref(regions).values}"
    HINT = "wrap the values in parentheses: IN (${ref(regions).values})"

    def _insight(self, filter_text):
        return {
            "name": "by_region",
            "props": {"type": "bar", "x": "?{ ${ref(sales).region} }", "y": "?{ 1 }"},
            "interactions": [{"filter": f"?{{ {filter_text} }}"}],
        }

    def test_validate_insight_reports_it_with_the_hint(self, integration_app):
        call(integration_app, "write_input", {"config": self.INPUT})

        result = call(integration_app, "validate_insight", {"config": self._insight(self.FILTER)})

        assert result["valid"] is False
        assert "Insight 'by_region'" in result["error"] and self.HINT in result["error"]

    def test_write_insight_refuses_it_and_saves_nothing(self, integration_app):
        call(integration_app, "write_input", {"config": self.INPUT})

        with pytest.raises(ToolError, match="Invalid insight") as raised:
            call(integration_app, "write_insight", {"config": self._insight(self.FILTER)})

        assert self.HINT in str(raised.value)
        assert "by_region" not in integration_app.insight_manager.cached_objects

    def test_the_api_routes_refuse_it_the_same_way(self, integration_app, integration_client):
        call(integration_app, "write_input", {"config": self.INPUT})
        config = self._insight(self.FILTER)

        saved = integration_client.post("/api/insights/by_region/", json=config)
        validated = integration_client.post("/api/insights/by_region/validate/", json=config)

        assert saved.status_code == 400 and self.HINT in saved.get_json()["error"]
        assert validated.status_code == 400 and self.HINT in validated.get_json()["error"]
        assert "by_region" not in integration_app.insight_manager.cached_objects

    def test_wrapped_values_are_written(self, integration_app):
        call(integration_app, "write_input", {"config": self.INPUT})
        config = self._insight("${ref(sales).region} IN (${ref(regions).values})")

        assert call(integration_app, "validate_insight", {"config": config}) == {"valid": True}
        assert call(integration_app, "write_insight", {"config": config})["status"] == "draft"


class TestAFieldInsideTheRefIsRefused:
    CONFIG = {
        "name": "by_day",
        "props": {"type": "bar", "x": "?{ ${ref(sales.region)} }", "y": "?{ COUNT(*) }"},
    }
    HINT = "Use '${ref(sales).region}'"

    def test_write_insight_refuses_it_and_saves_nothing(self, integration_app):
        with pytest.raises(ToolError, match="Invalid insight") as raised:
            call(integration_app, "write_insight", {"config": self.CONFIG})

        assert self.HINT in str(raised.value)
        assert "by_day" not in integration_app.insight_manager.cached_objects

    def test_the_api_route_refuses_it_the_same_way(self, integration_client):
        saved = integration_client.post("/api/insights/by_day/", json=self.CONFIG)

        assert saved.status_code == 400 and self.HINT in saved.get_json()["error"]


class TestAStaticFilterParsesInItsSourcesDialect:
    """A filter with no input is built in its source's dialect, so it is judged
    in that dialect alone: backticks parse in SQLite, not in DuckDB."""

    FILTER = "?{ `region` = 'North' }"

    def _insight(self):
        return {
            "name": "north",
            "props": {"type": "bar", "x": "?{ ${ref(sales).region} }", "y": "?{ 1 }"},
            "interactions": [{"filter": self.FILTER}],
        }

    def _model_on(self, app, source):
        model = {"name": "sales", "sql": "select 'North' as region", "source": f"ref({source})"}
        call(app, "write_model", {"config": model})

    def test_a_sqlite_source_accepts_it(self, integration_app):
        self._model_on(integration_app, "source")

        assert call(integration_app, "write_insight", {"config": self._insight()})["status"] == (
            "draft"
        )

    def test_a_duckdb_source_refuses_it_through_the_tool_and_the_route(
        self, integration_app, integration_client, tmp_path
    ):
        duckdb_source = {"name": "wh", "type": "duckdb", "database": str(tmp_path / "wh.duckdb")}
        call(integration_app, "write_source", {"config": duckdb_source})
        self._model_on(integration_app, "wh")

        with pytest.raises(ToolError, match="not valid SQL"):
            call(integration_app, "write_insight", {"config": self._insight()})
        response = integration_client.post("/api/insights/north/", json=self._insight())

        assert response.status_code == 400 and "not valid SQL" in response.get_json()["error"]
        assert integration_app.insight_manager.get("north") is None


class TestProjectId:
    """One registry serves a server hosting one project and a server hosting
    many, so `project_id` lives in the shared schemas and is ignored where
    there is nothing to choose. A cloud-only variant would be the same tools
    advertising different schemas."""

    def test_every_project_scoped_tool_advertises_it(self):
        without = {
            name
            for name, tool in TOOLS.items()
            if "project_id" not in tool.input_schema["properties"]
        }

        assert without == {"get_schema", "read_skill"}

    def test_it_is_never_required(self):
        required = {
            name
            for name, tool in TOOLS.items()
            if "project_id" in tool.input_schema.get("required", [])
        }

        assert required == set()

    def test_a_call_carrying_one_is_served_not_refused(self, integration_app):
        call(
            integration_app,
            "write_markdown",
            {"config": {"name": "scoped", "content": "# hi"}, "project_id": "ignored-here"},
        )

        assert "scoped" in integration_app.markdown_manager.cached_objects

    def test_no_handler_sees_it(self, integration_app):
        """`recommend_charts` validates strictly and refuses an unknown key, so
        it is the proof that `call` strips the id rather than passing it down."""
        result = call(
            integration_app,
            "recommend_charts",
            {"metrics": [], "dimensions": [], "project_id": "ignored-here"},
        )

        assert "recommendations" in result


class TestTheCallingContract:
    def test_an_unknown_tool_is_a_reason_not_a_crash(self, integration_app):
        with pytest.raises(ToolError, match="No tool named 'fly'"):
            call(integration_app, "fly", {})

    def test_a_missing_required_argument_is_too(self, integration_app):
        with pytest.raises(ToolError, match="'name' is required"):
            call(integration_app, "get_source", {})

    def test_every_tool_advertises_a_schema_and_a_description(self):
        for tool in TOOLS.values():
            assert tool.description.strip()
            assert tool.input_schema["type"] == "object"
            for required in tool.input_schema.get("required", []):
                assert required in tool.input_schema["properties"], tool.name


def _project_files(output_dir):
    """Every project file and its bytes under the test's own folder, for a
    byte-identical comparison. Never its parent: that temp directory is shared
    with other test processes."""
    found = {}
    for directory, _, names in os.walk(os.path.abspath(output_dir)):
        for name in names:
            if name.endswith((".visivo.yml", ".visivo.yaml")):
                path = os.path.join(directory, name)
                with open(path, "rb") as handle:
                    found[path] = handle.read()
    return found


class TestAWriteStagesAndRuns:
    """The agent saves in-process, so it misses the ``after_request`` hook that
    stages and runs a person's edit. Its write tool stages and runs instead."""

    def _staged_names(self, app):
        records = app.staged_manager.list() if hasattr(app.staged_manager, "list") else []
        return {getattr(r, "name", r.get("name") if isinstance(r, dict) else None) for r in records}

    def test_a_write_is_staged(self, integration_app):
        call(
            integration_app,
            "write_model",
            {"config": {"name": "agent-staged", "sql": "select 1 as n"}},
        )

        assert "agent-staged" in self._staged_names(integration_app)

    def test_a_presentation_only_write_stages_nothing(self, integration_app):
        """The staged set is what a RUN would build, not what a COMMIT would
        publish. A markdown moves no data, so it belongs in neither."""
        result = call(
            integration_app,
            "write_markdown",
            {"config": {"name": "agent-note-only", "content": "# hi"}},
        )

        assert "change" not in result
        assert "agent-note-only" not in self._staged_names(integration_app)

    def test_a_write_requests_a_run(self, integration_app, monkeypatch):
        import visivo.server.views.run_views as run_views

        requested = []
        monkeypatch.setattr(
            run_views, "request_run", lambda app, names: requested.append(list(names))
        )

        result = call(
            integration_app,
            "write_model",
            {"config": {"name": "agent-model", "sql": "select 1 as n"}},
        )

        assert requested == [["agent-model"]]
        assert result["change"] == "ran"


class TestRecommendChartsKnowsTheProjectsMetrics:
    """The tool flags a metric the project defines, so its KPI skeleton refs the
    metric instead of aggregating an aggregate."""

    SUBS = {"name": "subs", "sql": "select 1 as mrr", "source": "ref(source)"}

    def _value(self, app, name="total_mrr"):
        result = call(
            app,
            "recommend_charts",
            {
                "metrics": [{"name": name, "agg": "sum"}],
                "intent": "kpi",
                "context": {"model": "subs"},
            },
        )
        kpi = next(r for r in result["recommendations"] if r["family"] == "kpi")
        return next(
            line.split("value: ", 1)[1]
            for line in kpi["yaml_skeleton"].splitlines()
            if "value:" in line
        )

    def test_a_metric_inline_on_the_model(self, integration_app):
        model = {**self.SUBS, "metrics": [{"name": "total_mrr", "expression": "sum(mrr)"}]}
        call(integration_app, "write_model", {"config": model})

        assert self._value(integration_app) == "?{ ${ref(subs).total_mrr} }[0]"

    def test_a_draft_metric_scoped_to_the_model(self, integration_app, integration_client):
        call(integration_app, "write_model", {"config": self.SUBS})
        integration_client.post(
            "/api/metrics/total_mrr/", json={"expression": "sum(mrr)", "parentModel": "subs"}
        )

        assert self._value(integration_app) == "?{ ${ref(subs).total_mrr} }[0]"

    def test_a_project_level_metric(self, integration_app):
        call(integration_app, "write_model", {"config": self.SUBS})
        config = {"name": "total_mrr", "expression": "sum(${ref(subs).mrr})"}
        call(integration_app, "write_metric", {"config": config})

        assert self._value(integration_app) == "?{ ${ref(total_mrr)} }[0]"

    def test_a_metric_scoped_to_another_model_is_a_column_here(
        self, integration_app, integration_client
    ):
        integration_client.post(
            "/api/metrics/total_mrr/", json={"expression": "sum(mrr)", "parentModel": "other"}
        )

        assert self._value(integration_app) == "?{ SUM(${ref(subs).total_mrr}) }[0]"

    def test_a_column_is_aggregated(self, integration_app):
        call(integration_app, "write_model", {"config": self.SUBS})

        assert self._value(integration_app, "mrr") == "?{ SUM(${ref(subs).mrr}) }[0]"

    def test_a_flag_the_caller_set_is_kept(self, integration_app):
        result = call(
            integration_app,
            "recommend_charts",
            {
                "metrics": [{"name": "total_mrr", "agg": "sum", "defined": "project"}],
                "intent": "kpi",
                "context": {"model": "subs"},
            },
        )
        kpi = next(r for r in result["recommendations"] if r["family"] == "kpi")
        assert "value: ?{ ${ref(total_mrr)} }[0]" in kpi["yaml_skeleton"]


class TestEveryFailureIsARefusal:
    def _with_handler(self, monkeypatch, name, handler):
        from visivo.agent import tools

        broken = tools.Tool(name=name, description="", input_schema={}, handler=handler)
        monkeypatch.setitem(tools.TOOLS, name, broken)

    def test_an_unexpected_error_names_the_tool(self, integration_app, monkeypatch):
        def boom(app, arguments):
            raise RuntimeError("driver exploded")

        self._with_handler(monkeypatch, "get_theme", boom)

        with pytest.raises(ToolError, match="^get_theme failed: driver exploded$"):
            call(integration_app, "get_theme", {})

    def test_and_the_source_it_ran_against(self, integration_app, monkeypatch):
        def boom(app, arguments):
            raise RuntimeError("no such column")

        self._with_handler(monkeypatch, "query_source", boom)

        with pytest.raises(ToolError, match="^query_source failed on 'wh': no such column$"):
            call(integration_app, "query_source", {"source": "wh", "sql": "select 1"})

    def test_a_timeout_is_passed_through_as_its_own_message(self, integration_app, monkeypatch):
        from visivo.jobs.run_model_data_job import QueryTimeout

        def slow(app, arguments):
            raise QueryTimeout("Query did not return within 20s.")

        self._with_handler(monkeypatch, "query_source", slow)

        with pytest.raises(ToolError, match="^Query did not return within 20s.$"):
            call(integration_app, "query_source", {"source": "wh", "sql": "select 1"})

    def test_a_refusal_is_raised_unchanged(self, integration_app, monkeypatch):
        refusal = ToolError("no")

        def refuse(app, arguments):
            raise refusal

        self._with_handler(monkeypatch, "get_theme", refuse)

        with pytest.raises(ToolError) as raised:
            call(integration_app, "get_theme", {})
        assert raised.value is refusal


class TestProjectLevelFieldsMustReferenceAModel:
    """A project-level metric or dimension with no `${ref()}` is refused where
    it is written, not at commit, where it blocked every pending change."""

    @pytest.mark.parametrize("kind", ["metric", "dimension"])
    def test_write_refuses_and_stages_nothing(self, integration_app, kind):
        config = {"name": "mrr_total", "expression": "SUM(mrr)"}
        with pytest.raises(ToolError, match="must reference at least one model"):
            call(integration_app, f"write_{kind}", {"config": config})
        manager = getattr(integration_app, f"{kind}_manager")
        assert manager.get("mrr_total") is None

    @pytest.mark.parametrize("kind", ["metric", "dimension"])
    def test_validate_reports_it(self, integration_app, kind):
        config = {"name": "mrr_total", "expression": "SUM(mrr)"}
        result = call(integration_app, f"validate_{kind}", {"config": config})
        assert result["valid"] is False
        assert "must reference at least one model" in result["error"]

    def test_a_ref_is_accepted(self, integration_app):
        config = {"name": "mrr_total", "expression": "SUM(${ref(trips).mrr})"}
        assert call(integration_app, "validate_metric", {"config": config}) == {"valid": True}
        assert call(integration_app, "write_metric", {"config": config})["status"] == "draft"

    def test_the_http_save_refuses_it_too(self, integration_client, integration_app):
        response = integration_client.post(
            "/api/metrics/mrr_total/", json={"expression": "SUM(mrr)"}
        )
        assert response.status_code == 400
        assert "must reference at least one model" in response.get_json()["error"]
        assert integration_app.metric_manager.get("mrr_total") is None

    def test_a_nested_field_needs_no_ref(self, integration_client, integration_app):
        trips = {"sql": "select 1 as x", "source": "ref(source)"}
        assert integration_client.post("/api/models/trips/", json=trips).status_code == 201
        response = integration_client.post(
            "/api/metrics/n/", json={"expression": "count(*)", "parentModel": "trips"}
        )
        assert response.status_code in (200, 201)


class TestModelSqlThatDoesNotParse:
    BROKEN = {"name": "m", "sql": "SELEC fare AS f FROM trips", "source": "${ref(taxi)}"}

    def test_validate_model_rejects_it(self, integration_app):
        result = call(integration_app, "validate_model", {"config": self.BROKEN})

        assert result["valid"] is False
        assert "has SQL that does not parse" in result["error"]

    def test_valid_sql_still_validates(self, integration_app):
        config = {**self.BROKEN, "sql": "SELECT fare AS f FROM trips"}

        assert call(integration_app, "validate_model", {"config": config}) == {"valid": True}

    def test_a_projection_without_a_name_is_rejected_like_the_http_route(self, integration_app):
        config = {**self.BROKEN, "sql": "SELECT count(*) FROM trips"}

        result = call(integration_app, "validate_model", {"config": config})

        assert result["valid"] is False
        assert "no alias" in result["error"]

    def test_the_http_validate_route_agrees(self, integration_client):
        response = integration_client.post(
            "/api/models/m/validate/", json={"sql": self.BROKEN["sql"], "source": "${ref(taxi)}"}
        )

        assert response.status_code == 400

    def test_write_model_refuses_it_and_saves_nothing(self, integration_app):
        with pytest.raises(ToolError, match="Invalid model: .*has SQL that does not parse"):
            call(integration_app, "write_model", {"config": self.BROKEN})

        assert integration_app.model_manager.get("m") is None

    def test_the_http_save_refuses_it_too(self, integration_app, integration_client):
        response = integration_client.post(
            "/api/models/m/", json={"sql": self.BROKEN["sql"], "source": "${ref(taxi)}"}
        )

        assert response.status_code == 400
        assert "has SQL that does not parse" in response.get_json()["error"]
        assert integration_app.model_manager.get("m") is None


class TestToolTextCarriesNoTerminalColors:
    COLORED = "bad \x1b[4mtoken\x1b[0m here \x1b[1;31mred\x1b[m"

    def test_a_parse_error_is_plain_text(self, integration_app):
        config = {"name": "m", "sql": "SELEC fare AS f FROM trips", "source": "${ref(taxi)}"}

        result = call(integration_app, "validate_model", {"config": config})

        assert "\x1b" not in result["error"]

    def test_results_are_cleaned_at_any_depth(self, integration_app, monkeypatch):
        from visivo.agent.tools import Tool

        handler = lambda app, arguments: {"a": [self.COLORED, {"b": self.COLORED}], "n": 3}
        monkeypatch.setitem(TOOLS, "colored", Tool("colored", "", {}, handler))

        result = call(integration_app, "colored", {})

        assert result == {"a": ["bad token here red", {"b": "bad token here red"}], "n": 3}

    def test_refusals_are_cleaned(self, integration_app, monkeypatch):
        from visivo.agent.tools import Tool

        def handler(app, arguments):
            raise ToolError(self.COLORED)

        monkeypatch.setitem(TOOLS, "colored", Tool("colored", "", {}, handler))

        with pytest.raises(ToolError) as raised:
            call(integration_app, "colored", {})

        assert str(raised.value) == "bad token here red"

    def test_unexpected_errors_are_cleaned(self, integration_app, monkeypatch):
        from visivo.agent.tools import Tool

        def handler(app, arguments):
            raise RuntimeError(self.COLORED)

        monkeypatch.setitem(TOOLS, "colored", Tool("colored", "", {}, handler))

        with pytest.raises(ToolError) as raised:
            call(integration_app, "colored", {})

        assert "\x1b" not in str(raised.value)
        assert "bad token here red" in str(raised.value)


class TestInsightChecksReachEveryWriter:
    INDICATOR = {
        "name": "mrr_kpi",
        "props": {
            "type": "indicator",
            "value": "?{ SUM(${ref(trips).fare}) }",
            "number": {"valueformat": ",.0f"},
        },
    }

    def test_validate_insight_warns_about_a_column_valued_indicator(self, integration_app):
        result = call(integration_app, "validate_insight", {"config": self.INDICATOR})

        assert result["valid"] is True
        assert any("[0]" in warning for warning in result["warnings"])

    def test_write_insight_still_warns_the_same_way(self, integration_app):
        written = call(integration_app, "write_insight", {"config": self.INDICATOR})

        assert any("[0]" in warning for warning in written["warnings"])

    def test_a_clean_insight_has_no_warnings_key(self, integration_app):
        config = {
            **self.INDICATOR,
            "props": {**self.INDICATOR["props"], "value": "?{ SUM(${ref(trips).fare}) }[0]"},
        }

        assert call(integration_app, "validate_insight", {"config": config}) == {"valid": True}

    UNBALANCED = {
        "name": "bad_sort",
        "props": {"type": "bar", "x": "?{ ${ref(trips).a} }", "y": "?{ sum(${ref(trips).b}) }"},
        "interactions": [{"sort": "?{ sum(${ref(trips).b} DESC }"}],
    }

    def test_validate_insight_rejects_a_sort_that_does_not_parse(self, integration_app):
        result = call(integration_app, "validate_insight", {"config": self.UNBALANCED})

        assert result["valid"] is False
        assert "Cannot parse sort expression" in result["error"]

    def test_write_insight_rejects_it_and_stages_nothing(self, integration_app):
        with pytest.raises(ToolError, match="Cannot parse sort expression"):
            call(integration_app, "write_insight", {"config": self.UNBALANCED})

        assert integration_app.insight_manager.get("bad_sort") is None

    def test_the_http_save_rejects_it(self, integration_client):
        body = {k: v for k, v in self.UNBALANCED.items() if k != "name"}
        response = integration_client.post("/api/insights/bad_sort/", json=body)

        assert response.status_code == 400


class TestADuckLakeCredentialIsAnEnvVarReference:
    """The rule is in the model, so each writer refuses a plaintext or masked value
    and no writer repeats it."""

    @staticmethod
    def _source(password):
        return {
            "name": "lake",
            "type": "duckdb",
            "database": ":memory:",
            "attach": [
                {
                    "schema_name": "lake",
                    "ducklake": {
                        "catalog": {
                            "host": "db.example.com",
                            "database": "ducklake",
                            "username": "reader",
                            "password": password,
                        }
                    },
                }
            ],
        }

    @pytest.mark.parametrize("password", ["plain-text-7c1", "**********"])
    def test_the_tool_and_the_route_refuse_a_value(
        self, integration_app, integration_client, password
    ):
        with pytest.raises(ToolError, match="must be an environment variable reference") as error:
            call(integration_app, "write_source", {"config": self._source(password)})
        validated = call(integration_app, "validate_source", {"config": self._source(password)})
        response = integration_client.post("/api/sources/lake/", json=self._source(password))

        assert "plain-text-7c1" not in str(error.value)
        assert validated["valid"] is False and "plain-text-7c1" not in validated["error"]
        assert response.status_code == 400
        assert "must be an environment variable reference" in response.get_json()["error"]
        assert integration_app.source_manager.get("lake") is None

    def test_the_tool_and_the_route_keep_a_reference(self, integration_app, integration_client):
        config = self._source("${env.LAKE_CATALOG_PASSWORD}")

        call(integration_app, "write_source", {"config": config})
        echoed = call(integration_app, "get_source", {"name": "lake"})
        response = integration_client.post("/api/sources/lake/", json=echoed)

        assert response.status_code in (200, 201)
        saved = integration_app.source_manager.get("lake").model_dump(mode="json")
        assert saved["attach"][0]["ducklake"]["catalog"]["password"] == (
            "${env.LAKE_CATALOG_PASSWORD}"
        )


class TestADuckLakeDatabaseReachesEveryWriter:
    """`database` of a DuckDB source can be a DuckLake object. The rules for it are in
    the model, so the agent tool and the API route accept and refuse the same configs."""

    @staticmethod
    def _source(secret="${env.AWS_SECRET_ACCESS_KEY}", **lake):
        return {
            "name": "lake",
            "type": "duckdb",
            "database": {
                "catalog": "ducklake:sqlite:local/catalog.sqlite",
                "data_path": "s3://bucket/lake/",
                "storage": {"type": "s3", "key_id": "AKIAEXAMPLE", "secret": secret},
                **lake,
            },
        }

    @pytest.mark.parametrize("secret", ["plain-text-7c1", "**********"])
    def test_the_tool_and_the_route_refuse_a_storage_secret_value(
        self, integration_app, integration_client, secret
    ):
        config = self._source(secret)

        with pytest.raises(ToolError, match="must be an environment variable reference") as error:
            call(integration_app, "write_source", {"config": config})
        validated = call(integration_app, "validate_source", {"config": config})
        response = integration_client.post("/api/sources/lake/", json=config)

        assert "plain-text-7c1" not in str(error.value)
        assert validated["valid"] is False and "plain-text-7c1" not in validated["error"]
        assert response.status_code == 400
        assert "must be an environment variable reference" in response.get_json()["error"]
        assert integration_app.source_manager.get("lake") is None

    def test_the_tool_and_the_route_refuse_a_data_path_of_another_store(
        self, integration_app, integration_client
    ):
        config = self._source(data_path="gs://bucket/lake/")
        message = "storage type 's3' needs a data_path that starts with 's3://'"

        with pytest.raises(ToolError) as error:
            call(integration_app, "write_source", {"config": config})
        response = integration_client.post("/api/sources/lake/", json=config)

        assert message in str(error.value)
        assert response.status_code == 400 and message in response.get_json()["error"]
        assert integration_app.source_manager.get("lake") is None

    def test_the_tool_and_the_route_keep_the_object(self, integration_app, integration_client):
        config = self._source()

        call(integration_app, "write_source", {"config": config})
        echoed = call(integration_app, "get_source", {"name": "lake"})
        response = integration_client.post("/api/sources/lake/", json=echoed)
        listed = integration_client.get("/api/sources/lake/")

        assert response.status_code in (200, 201)
        saved = integration_app.source_manager.get("lake").model_dump(
            mode="json", exclude_none=True
        )
        assert saved["database"] == {
            "catalog": "ducklake:sqlite:local/catalog.sqlite",
            "data_path": "s3://bucket/lake/",
            "read_only": True,
            "storage": {
                "type": "s3",
                "key_id": "AKIAEXAMPLE",
                "secret": "${env.AWS_SECRET_ACCESS_KEY}",
            },
        }
        assert listed.status_code == 200
        assert "${env.AWS_SECRET_ACCESS_KEY}" in listed.get_data(as_text=True)

    AWS_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYzEXAMPLEKEY"
    LONG_SECRET = "Zq7" + "".join(f"{n:02d}xK" for n in range(50))

    @pytest.mark.parametrize(
        "storage, secret",
        [
            ({"type": "azure", "account_name": "a", "account_key": AWS_SECRET}, AWS_SECRET),
            ({"type": "s3", "key_id": "AK", "secret_access_key": AWS_SECRET}, AWS_SECRET),
            (
                {
                    "type": "s3",
                    "key_id": "AK",
                    "secret": "${env.AWS_SECRET_ACCESS_KEY}",
                    "session_token": LONG_SECRET,
                },
                LONG_SECRET,
            ),
            ({"type": "aws", "key_id": "AK", "secret": AWS_SECRET}, AWS_SECRET),
            ({"key_id": "AK", "secret": AWS_SECRET}, AWS_SECRET),
        ],
    )
    def test_the_tool_and_the_route_repeat_no_part_of_a_secret(
        self, integration_app, integration_client, monkeypatch, storage, secret
    ):
        from visivo.logger.logger import Logger

        logged = []
        for level in ("debug", "info", "error"):
            monkeypatch.setattr(Logger.instance(), level, logged.append)
        config = self._source()
        config["database"]["storage"] = storage

        with pytest.raises(ToolError) as error:
            call(integration_app, "write_source", {"config": config})
        validated = call(integration_app, "validate_source", {"config": config})
        response = integration_client.post("/api/sources/lake/", json=config)

        assert validated["valid"] is False and response.status_code == 400
        text = "\n".join(
            [str(error.value), str(validated), response.get_data(as_text=True)]
            + [str(line) for line in logged]
        )
        assert not [secret[i : i + 8] for i in range(len(secret) - 7) if secret[i : i + 8] in text]
        assert integration_app.source_manager.get("lake") is None


class TestWriteExamples:
    """The examples in the write_* descriptions are what an agent copies first,
    so each must validate as the type it documents."""

    @pytest.mark.parametrize("type_key", ["insights", "charts"])
    def test_each_example_is_a_valid_config(self, integration_app, type_key):
        from visivo.agent.tools import WRITE_EXAMPLES, _manager

        _manager(integration_app, type_key).validate_object(WRITE_EXAMPLES[type_key])

    def test_the_example_reaches_the_write_tool(self):
        from visivo.agent.tools import TOOLS

        assert '"insights": ["${ref(revenue_by_month)}"]' in TOOLS["write_chart"].description
        assert "?{ sum(${ref(orders).amount}) }" in TOOLS["write_insight"].description
