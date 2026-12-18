from visivo.parsers.serializer import Serializer
from visivo.server.managers.chart_manager import ChartManager
from visivo.server.managers.dashboard_manager import DashboardManager
from visivo.server.managers.dimension_manager import DimensionManager
from visivo.server.managers.input_manager import InputManager
from visivo.server.managers.insight_manager import InsightManager
from visivo.server.managers.markdown_manager import MarkdownManager
from visivo.server.managers.metric_manager import MetricManager
from visivo.server.managers.model_manager import ModelManager
from visivo.server.managers.relation_manager import RelationManager
from visivo.server.managers.source_manager import SourceManager
from visivo.server.managers.table_manager import TableManager


def _published(entries):
    for entry in entries:
        entry["status"] = "published"
    return entries


def _without_connection_details(source_entry):
    """A dist is often public: ship only what lineage draws, never hosts or users."""
    return {
        **source_entry,
        "config": {"type": source_entry.get("config", {}).get("type")},
    }


def collect_dist_lists(project, working_dir=None) -> dict:
    """Every `/api/<type>/` list body, built by the managers `visivo serve` uses.

    Charts, tables, markdowns and inputs keep the config `collect_item_lists`
    gives them, because a template dashboard renders from it (a table's model
    is inlined there). Only `child_item_names` comes from the manager.
    """
    dag = project.dag()

    def loaded(manager):
        manager.load(dag)
        return manager

    sources = loaded(SourceManager(project_dir=working_dir))
    models = loaded(ModelManager())
    dimensions = loaded(DimensionManager())
    metrics = loaded(MetricManager())
    relations = loaded(RelationManager())
    insights = loaded(InsightManager())
    inputs = loaded(InputManager())
    markdowns = loaded(MarkdownManager())
    charts = loaded(ChartManager())
    tables = loaded(TableManager())
    dashboards = loaded(DashboardManager())

    cached_models = list(models.cached_objects.values())

    lists = {
        "sources": [
            _without_connection_details(entry) for entry in sources.get_all_sources_with_status()
        ],
        "models": models.get_all_models_with_status(),
        "dimensions": dimensions.get_all_dimensions_with_status(cached_models=cached_models),
        "metrics": metrics.get_all_metrics_with_status(cached_models=cached_models),
        "relations": relations.get_all_relations_with_status(),
        "insights": insights.get_all_insights_with_status(),
        "inputs": inputs.get_all_inputs_with_status(),
        "markdowns": markdowns.get_all_markdowns_with_status(),
        "charts": charts.get_all_charts_with_status(),
        "tables": tables.get_all_tables_with_status(),
        "dashboards": dashboards.get_all_dashboards_with_status(),
    }

    renderable = Serializer(project=project).collect_item_lists()
    for list_key, entries in renderable.items():
        config_by_name = {entry["name"]: entry["config"] for entry in entries}
        for entry in lists[list_key]:
            if entry["name"] in config_by_name:
                entry["config"] = config_by_name[entry["name"]]

    return {list_key: _published(entries) for list_key, entries in lists.items()}
