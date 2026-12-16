"""Rename an object and rewrite every `${ref(old)}` that pointed at it.

The cloud half has existed since VIS-917 (`core`'s `services/rename.py`);
locally there was nothing — `ProjectWriter._rename` raised `NotImplementedError`
and no route reached it. This is the local equivalent, working against the
manager's cached (draft) tier so a rename commits like any other edit.

WHY REFERENCES BECOME MODIFIED

A reference's config genuinely changes — `${ref(orders)}` becomes
`${ref(purchases)}` — so marking it modified is not bookkeeping, it is the
truth. It also does real work: `ProjectWriter` only loads the files of changed
objects, so a reference living in an otherwise-untouched file would not have its
file loaded, and the rewrite would be silently dropped on commit.

The renamed object itself cannot ride that path. `_update` finds an object in
YAML by matching `name:` against the name it is called with, and after a rename
the YAML still holds the old one — the search would miss and the update would
no-op. That is what `_rename(old, new)` is for, and why the stub always took two
names.

Refs are `${ref(name)}` template tokens resolved pre-compile, not SQL, so they
are rewritten with the same pattern the codebase uses to extract them. sqlglot
cannot parse a `${ref()}` token and is not involved.

Nested metrics/dimensions are out of scope: they are not their own record, so
they have no row to rename.
"""

import re

from pydantic import SecretStr

from visivo.models.base.named_model import new_name_error
from visivo.models.dashboards.template_dashboard import TemplateDashboard
from visivo.server.managers.object_manager import SaveRefusedError, deferred_type_rules

TYPE_TO_MANAGER = {
    "sources": "source_manager",
    "models": "model_manager",
    "metrics": "metric_manager",
    "dimensions": "dimension_manager",
    "relations": "relation_manager",
    "insights": "insight_manager",
    "charts": "chart_manager",
    "tables": "table_manager",
    "markdowns": "markdown_manager",
    "inputs": "input_manager",
    "dashboards": "dashboard_manager",
}


class RenameError(Exception):
    """A rename failure carrying the HTTP status the view should return."""

    def __init__(self, message, status):
        super().__init__(message)
        self.message = message
        self.status = status


def _ref_pattern(old_name):
    """Matches ref(old), ref("old"), ref('old') — bare or inside ${...}.

    The back-referenced quote group pins the exact name and preserves whichever
    quoting style the author used. Mirrors core's `_ref_pattern` so the two
    halves rewrite identically.
    """
    return re.compile(r"ref\(\s*([\"']?)" + re.escape(old_name) + r"\1\s*\)")


def _rewrite(value, pattern, new_name):
    if isinstance(value, str):
        return pattern.sub(lambda m: f"ref({m.group(1)}{new_name}{m.group(1)})", value)
    if isinstance(value, list):
        return [_rewrite(v, pattern, new_name) for v in value]
    if isinstance(value, dict):
        return {k: _rewrite(v, pattern, new_name) for k, v in value.items()}
    return value


def _managers(flask_app):
    for type_key, attribute in TYPE_TO_MANAGER.items():
        manager = getattr(flask_app, attribute, None)
        if manager is not None:
            yield type_key, manager


def _current_objects(manager):
    """Every object the manager knows, cached tier winning over published.

    A rename has to see the draft state — renaming onto a name that only exists
    as an uncommitted draft is still a collision.
    """
    objects = dict(manager.published_objects)
    for name, obj in manager.cached_objects.items():
        if obj is None:
            objects.pop(name, None)  # marked for deletion
        else:
            objects[name] = obj
    return objects


def _config_of(obj):
    config = obj.model_dump(mode="json", exclude_none=True)
    # The JSON dump masks secrets; a re-save of the mask under a new name has nothing to keep.
    for field in getattr(type(obj), "model_fields", {}):
        value = getattr(obj, field, None)
        if isinstance(value, SecretStr):
            config[field] = value.get_secret_value()
    return config


def _all_names(flask_app):
    names = set()
    for _type_key, manager in _managers(flask_app):
        names.update(_current_objects(manager).keys())
    return names


def _validate(flask_app, type_key, old_name, new_name):
    """The manager and object being renamed, or raise."""
    if type_key not in TYPE_TO_MANAGER:
        raise RenameError(f"Unknown resource type '{type_key}'.", 400)
    if not new_name or new_name == old_name:
        raise RenameError("A different new name is required.", 400)

    manager = getattr(flask_app, TYPE_TO_MANAGER[type_key], None)
    if manager is None:
        raise RenameError(f"Unknown resource type '{type_key}'.", 400)

    target = _current_objects(manager).get(old_name)
    if target is None and hasattr(manager, "rename_nested"):
        target = manager.get(old_name)
    if target is None:
        raise RenameError(f"No {type_key} named '{old_name}'.", 404)

    # visivo names are project-global, so a collision crosses every type.
    if new_name in _all_names(flask_app):
        raise RenameError(f"A resource named '{new_name}' already exists.", 409)
    bad_name = new_name_error(type(target), new_name)
    if bad_name:
        raise RenameError(bad_name, 400)

    # A template's HTML lives in a file the rename can't rewrite.
    if isinstance(target, TemplateDashboard):
        raise RenameError(f"'{old_name}' is a template dashboard; rename it in its YAML file.", 400)
    for dashboard in _current_objects(flask_app.dashboard_manager).values():
        if isinstance(dashboard, TemplateDashboard) and old_name in dashboard.item_names():
            raise RenameError(
                f"Template dashboard '{dashboard.name}' places '{old_name}'. Rename it in "
                "that dashboard's template too.",
                409,
            )

    return manager, target


def rename_impact(flask_app, *, type_key, old_name, new_name):
    """What the rename would change, without changing it.

    Same validation and the same traversal `rename_object` applies, so a preview
    cannot promise something the rename then refuses.
    """
    manager, target = _validate(flask_app, type_key, old_name, new_name)
    pattern = _ref_pattern(old_name)

    references = []
    for other_type, other_manager in _managers(flask_app):
        for name, obj in _current_objects(other_manager).items():
            if other_type == type_key and name == old_name:
                continue
            config = _config_of(obj)
            if _rewrite(config, pattern, new_name) == config:
                continue
            status = other_manager.get_status(name)
            references.append(
                {
                    "type": other_type,
                    "name": name,
                    "status": status.value if status else "published",
                }
            )

    references.sort(key=lambda entry: (entry["type"], entry["name"]))
    target_status = manager.get_status(old_name)
    return {
        "target": {
            "type": type_key,
            "name": old_name,
            "new_name": new_name,
            "status": target_status.value if target_status else "published",
        },
        "references": references,
    }


def _refused_now(manager, name, obj):
    """True when ``manager`` refuses ``obj`` as it is before the rename."""
    try:
        manager.check_save(name, obj)
    except SaveRefusedError:
        return True
    return False


def rename_object(flask_app, *, type_key, old_name, new_name):
    """Apply the rename to the cached tier. Returns the same shape as the
    preview, describing what was changed.

    The rename writes every object or none. The type rules are judged when all
    the objects are written, because a rule can read more than one of them. A
    refusal that the rename causes becomes a ``RenameError`` and the cached tier
    goes back to what it was. An object that was refused before the rename is
    renamed as it is, because the rename does not cause that problem.
    """
    impact = rename_impact(flask_app, type_key=type_key, old_name=old_name, new_name=new_name)
    manager, target = _validate(flask_app, type_key, old_name, new_name)
    pattern = _ref_pattern(old_name)

    references = []
    for reference in impact["references"]:
        other_manager = getattr(flask_app, TYPE_TO_MANAGER[reference["type"]])
        obj = _current_objects(other_manager)[reference["name"]]
        references.append((other_manager, reference["name"], obj))
    judged = [(manager, new_name)] if not _refused_now(manager, old_name, target) else []
    judged += [(m, name) for m, name, obj in references if not _refused_now(m, name, obj)]

    nested = bool(getattr(target, "_parent_name", None)) and hasattr(manager, "rename_nested")
    owners = [flask_app.model_manager] if nested else []
    touched = {id(m): m for m in [manager] + owners + [m for m, _name, _obj in references]}.values()
    before = [(m, dict(m.cached_objects), dict(m.renames)) for m in touched]
    try:
        with deferred_type_rules():
            if nested:
                manager.rename_nested(old_name, new_name)
            else:
                config = _config_of(target)
                config["name"] = new_name
                manager.save_from_config(config)
                # Only an object with a published name has a YAML entry for the commit
                # to rename; a draft is just re-keyed. Either way the old name's draft
                # now lives under the new name, so it must not be committed as well.
                if old_name in manager.published_objects or manager.renamed_from(old_name):
                    manager.record_rename(old_name, new_name)
                manager.delete_from_cache(old_name)
            for other_manager, _name, obj in references:
                other_manager.save_from_config(_rewrite(_config_of(obj), pattern, new_name))
        for judged_manager, name in judged:
            cached = judged_manager.cached_objects
            judged_manager.check_save(
                name, cached[name] if name in cached else judged_manager.get(name)
            )
    except Exception as error:
        for restored, cached, renames in before:
            restored.cached_objects.clear()
            restored.cached_objects.update(cached)
            restored.renames.clear()
            restored.renames.update(renames)
        if isinstance(error, SaveRefusedError):
            raise RenameError(str(error), error.status) from error
        raise

    return impact
