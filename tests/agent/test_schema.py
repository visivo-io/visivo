"""Per-type schema slices (VIS-1334).

The whole project schema is 3.2 MB and cannot go in a context window. What
makes a slice useful is not that it is small — it is that it is small AND
self-contained enough to author from, which is the tension these pin.
"""

import json

import pytest

from visivo.agent.schema import SchemaSlicer
from visivo.agent.tools import ToolError, call


@pytest.fixture(scope="module")
def slicer():
    """Generating the project schema is the expensive part; slice from one."""
    return SchemaSlicer()


def _kb(payload):
    return len(json.dumps(payload)) / 1024


class TestItFitsInAContextWindow:
    def test_a_model_is_under_ten_kilobytes(self, slicer):
        """Its raw transitive closure is 48 KB — a model's `source` field
        reaches every source flavour, and an agent authoring a model needs
        none of them."""
        assert _kb(slicer.for_type("models")) < 10

    @pytest.mark.parametrize(
        "type_key", ["models", "metrics", "dimensions", "relations", "markdowns", "tables"]
    )
    def test_the_types_an_agent_authors_are_small(self, slicer, type_key):
        assert _kb(slicer.for_type(type_key)) < 10

    def test_even_the_big_ones_are_kilobytes_not_megabytes(self, slicer):
        """Chart and insight closures ARE the whole 3.2 MB schema, because
        their props reach Plotly."""
        for type_key in ("charts", "insights", "dashboards", "inputs"):
            assert _kb(slicer.for_type(type_key)) < 50, type_key

    def test_the_sources_slice_holds_every_source_type(self, slicer):
        """One slice describes ten source types, a DuckLake and its three storage types."""
        assert _kb(slicer.for_type("sources")) < 60


class TestNoPlotlyEverArrives:
    """Layout is 414 KB and each trace def is 80–95 KB. They describe a
    rendering library, not Visivo's vocabulary."""

    def test_no_slice_embeds_layout_or_a_trace(self, slicer):
        for type_key in slicer.type_keys():
            embedded = slicer.for_type(type_key)["$defs"]
            for heavy in ("Layout", "Scatter", "Scatter3d", "Bar"):
                assert heavy not in embedded, f"{type_key} embedded {heavy}"

    def test_no_slice_is_anywhere_near_the_whole_schema(self, slicer):
        for type_key in slicer.type_keys():
            assert _kb(slicer.for_type(type_key)) < 100, type_key

    def test_a_chart_is_told_what_to_do_instead(self, slicer):
        notes = " ".join(slicer.for_type("charts")["notes"])

        assert "validate_chart" in notes


class TestAStoppedReferenceSaysWhereToGo:
    """A dangling `$ref` an agent cannot resolve is worse than a pointer."""

    def test_a_models_source_points_at_the_source_type(self, slicer):
        text = json.dumps(slicer.for_type("models"))

        assert "get_schema('sources')" in text
        assert "${ref(name)}" in text

    def test_no_slice_leaves_an_unresolvable_ref(self, slicer):
        """Every `#/$defs/x` a slice still mentions must be a def it carries."""
        for type_key in slicer.type_keys():
            sliced = slicer.for_type(type_key)
            carried = set(sliced["$defs"])
            referenced = set()
            _collect_refs(sliced["$defs"], referenced)
            assert referenced <= carried, (type_key, referenced - carried)

    def test_a_union_type_says_it_is_one(self, slicer):
        notes = " ".join(slicer.for_type("dashboards")["notes"])

        assert "union" in notes.lower()
        assert "ExternalDashboard" in notes


class TestTheTool:
    def test_it_takes_the_singular_an_agent_would_reach_for(self):
        """Every other tool is named get_model, write_model — so 'model' is
        what an agent will pass."""
        assert call(None, "get_schema", {"type": "model"}) == call(
            None, "get_schema", {"type": "models"}
        )

    def test_an_unknown_type_lists_the_real_ones(self):
        with pytest.raises(ToolError, match="models"):
            call(None, "get_schema", {"type": "widget"})

    def test_it_says_what_it_needs(self):
        with pytest.raises(ToolError, match="'type' is required"):
            call(None, "get_schema", {})


class TestAuthoringFromTheSliceAlone:
    """The acceptance that matters: the slice has to be enough to write a
    valid object with, not merely small."""

    def _required(self, sliced, def_name):
        return set(sliced["$defs"][def_name].get("required", []))

    def test_a_slice_says_a_name_is_needed(self, slicer):
        """SqlModel's schema marks nothing required — but `write_model` stores
        the object under its name and rejects a config without one. The note
        closes that gap so the agent does not learn it from a rejection."""
        notes = " ".join(slicer.for_type("models")["notes"])

        assert "name" in notes
        assert "sql" in slicer.for_type("models")["$defs"]["SqlModel"]["properties"]

    def test_and_what_it_says_actually_validates(self, integration_app, slicer):
        """Authored from the slice, checked by the manager the routes use."""
        sliced = slicer.for_type("models")
        assert "sql" in sliced["$defs"]["SqlModel"]["properties"]

        result = call(
            integration_app,
            "validate_model",
            {"config": {"name": "from-slice", "sql": "select 1 as x"}},
        )

        assert result == {"valid": True}

    def test_a_metric_authored_from_its_slice_validates(self, integration_app, slicer):
        sliced = slicer.for_type("metrics")
        assert "expression" in self._required(sliced, "Metric")

        result = call(
            integration_app,
            "validate_metric",
            # No hyphen: a metric name becomes a SQL identifier.
            {"config": {"name": "from_slice", "expression": "sum(${ref(trips).x})"}},
        )

        assert result == {"valid": True}

    def test_and_a_rejection_says_what_to_fix(self, integration_app):
        """The other half of "author with get_schema plus validate": when the
        slice does not carry a constraint, the rejection has to name it."""
        result = call(
            integration_app,
            "validate_metric",
            {"config": {"name": "from-slice", "expression": "sum(x)"}},
        )

        assert result["valid"] is False
        assert "letters" in result["error"]


def _collect_refs(node, found):
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "$ref" and isinstance(value, str) and value.startswith("#/$defs/"):
                found.add(value.rsplit("/", 1)[-1])
            else:
                _collect_refs(value, found)
    elif isinstance(node, list):
        for item in node:
            _collect_refs(item, found)


class TestTypeKeysComeFromOneSource:
    """The slicer and the tool registry describe the same set of types.

    Raised in review on #719: the list was hardcoded here while
    ``tools.py`` and ``remote.py`` both derive theirs from
    ``TYPE_TO_MANAGER``. Two lists means a new type gets tools but no schema
    slice, and the agent is told it may write something it cannot look up.
    """

    def test_every_type_with_tools_has_a_schema_slice(self):
        """Stated against the TOOLS, which is what the claim is actually about.

        It used to compare against ``TYPE_TO_MANAGER``, which was the same set
        while every writable type had a manager. ``theme`` is a singleton with
        hand-written tools and no manager, so comparing to the map would now
        say a type the agent can write has no slice — the exact failure this
        guards, asserted backwards.
        """
        from visivo.agent import tools
        from visivo.agent.schema import _TYPE_KEYS

        writable = {
            name[len("write_") :] for name in tools.tool_names() if name.startswith("write_")
        }

        assert {key[:-1] if key.endswith("s") else key for key in _TYPE_KEYS} == writable

    def test_a_managed_type_is_still_covered_by_the_map(self):
        from visivo.agent.schema import _TYPE_KEYS
        from visivo.server.rename_service import TYPE_TO_MANAGER

        assert set(TYPE_TO_MANAGER) <= set(_TYPE_KEYS)

    def test_adding_a_type_needs_no_edit_here(self, monkeypatch):
        """The property the comment claimed but the hardcoded tuple did not
        deliver."""
        from visivo.server import rename_service

        monkeypatch.setitem(rename_service.TYPE_TO_MANAGER, "widgets", "widget_manager")

        import importlib

        from visivo.agent import schema as schema_module

        importlib.reload(schema_module)
        try:
            assert "widgets" in schema_module._TYPE_KEYS
        finally:
            rename_service.TYPE_TO_MANAGER.pop("widgets", None)
            importlib.reload(schema_module)

    def test_project_metadata_is_not_mistaken_for_an_authorable_type(self):
        """Why this derives from TYPE_TO_MANAGER and not Project.model_fields:
        the model carries metadata and collections the agent has no tools for,
        so a new field there must not become a schema slice."""
        from visivo.agent.schema import _TYPE_KEYS

        for not_a_type in ("path", "name", "cli_version", "destinations", "alerts", "tests"):
            assert not_a_type not in _TYPE_KEYS


class TestInlineOnlyFieldsStayInline:
    def test_a_models_metrics_and_dimensions_are_objects_not_refs(self, slicer):
        properties = slicer.for_type("models")["$defs"]["SqlModel"]["properties"]

        for field, target in (("metrics", "Metric"), ("dimensions", "Dimension")):
            assert properties[field]["items"] == {"$ref": f"#/$defs/{target}"}

    def test_the_inline_types_travel_with_the_slice(self, slicer):
        defs = slicer.for_type("models")["$defs"]

        assert {"Metric", "Dimension"} <= set(defs)

    def test_a_field_that_accepts_a_ref_string_still_points(self, slicer):
        source = slicer.for_type("models")["$defs"]["SqlModel"]["properties"]["source"]

        assert "A reference to an existing" in json.dumps(source)

    def test_a_dashboard_input_still_points_at_a_ref(self, slicer):
        item = slicer.for_type("dashboards")["$defs"]["Item"]["properties"]["input"]

        assert "A reference to an existing SingleSelectInput" in json.dumps(item)


class TestInsightSchemaMatchesTheModel:
    def test_insight_schema_lists_no_layout_the_model_rejects(self, integration_app):
        properties = call(integration_app, "get_schema", {"type": "insights"})["$defs"]["Insight"][
            "properties"
        ]
        assert "layout" not in properties

        config = {"name": "i", "props": {"type": "bar"}, "layout": {"title": "x"}}
        with pytest.raises(ToolError, match="Extra inputs are not permitted"):
            call(integration_app, "write_insight", {"config": config})


def test_sources_offer_the_file_type_and_not_the_types_it_replaces(slicer):
    sliced = slicer.for_type("sources")
    assert "FileSource" in sliced["accepts"]
    for replaced in ("CSVFileSource", "ExcelFileSource"):
        assert replaced not in json.dumps(sliced)
