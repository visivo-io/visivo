from typing import Optional, Tuple, TypeVar

from visivo.server.managers.object_manager import (
    ObjectManager,
    ObjectStatus,
    SaveRefusedError,
    location_free_dump,
)

T = TypeVar("T")


class NestedFieldManager(ObjectManager[T]):
    """A manager for a field type that a model can also define inside itself.

    A field defined inside a model is part of that model: its draft is the draft
    model, never an entry in this manager's cache. Saving, deleting or renaming one
    writes the parent model through ``model_manager``, so the model editor, the
    field editor and the commit all read one copy.
    """

    MODEL_KEY: str = ""

    def __init__(self):
        super().__init__()
        self.model_manager = None

    def _draft_models(self) -> dict:
        return self.model_manager.cached_objects if self.model_manager is not None else {}

    def _nested_draft(self, name: str) -> Tuple[bool, Optional[T]]:
        """``(True, field)`` when a draft model decides ``name``: the field it
        defines, or ``None`` when the draft no longer has it."""
        drafts = self._draft_models()
        for model_name, model in drafts.items():
            if model is None:
                continue
            for field in getattr(model, self.MODEL_KEY, None) or []:
                if getattr(field, "name", None) == name:
                    found = field.model_copy()
                    found.set_parent_name(model_name)
                    return True, found
        parent = getattr(self._published_objects.get(name), "_parent_name", None)
        if parent and parent in drafts:
            return True, None
        return False, None

    def get(self, name: str) -> Optional[T]:
        if name not in self._cached_objects:
            decided, field = self._nested_draft(name)
            if decided:
                return field
        return super().get(name)

    def get_status(self, name: str) -> Optional[ObjectStatus]:
        if name not in self._cached_objects:
            decided, field = self._nested_draft(name)
            if decided:
                published = self._published_objects.get(name)
                if field is None:
                    return ObjectStatus.DELETED if published is not None else None
                if published is None:
                    return ObjectStatus.NEW
                if self.objects_equal(field, published):
                    return ObjectStatus.PUBLISHED
                return ObjectStatus.MODIFIED
        return super().get_status(name)

    def save(self, name: str, obj: T) -> None:
        parent = getattr(obj, "_parent_name", None)
        if not parent or self.model_manager is None:
            super().save(name, obj)
            return
        self.check_save(name, obj)
        previous = getattr(self.get(name), "_parent_name", None)
        if previous and previous != parent:
            self._write_parent(previous, replace=name, entry=None)
        self._write_parent(parent, replace=name, entry=obj)
        with self._lock:
            self._cached_objects.pop(name, None)

    def mark_for_deletion(self, name: str) -> bool:
        parent = getattr(self.get(name), "_parent_name", None)
        if not parent or self.model_manager is None:
            return super().mark_for_deletion(name)
        self._write_parent(parent, replace=name, entry=None)
        with self._lock:
            self._cached_objects.pop(name, None)
        return True

    def rename_nested(self, old_name: str, new_name: str) -> bool:
        """Rename a field defined inside a model, in place in that model. Returns
        ``False`` when ``old_name`` is not such a field."""
        field = self.get(old_name)
        parent = getattr(field, "_parent_name", None)
        if not parent or self.model_manager is None:
            return False
        renamed = field.model_copy(update={"name": new_name})
        renamed.set_parent_name(parent)
        self.check_save(new_name, renamed)
        self._write_parent(parent, replace=old_name, entry=renamed)
        with self._lock:
            self._cached_objects.pop(old_name, None)
        return True

    def _write_parent(self, parent: str, replace: str, entry: Optional[T]) -> None:
        model = self.model_manager.get(parent)
        if model is None:
            raise SaveRefusedError(f"Model '{parent}' does not exist.")
        config = location_free_dump(model, mode="json", exclude_none=True)
        fields = [f for f in config.get(self.MODEL_KEY) or [] if f.get("name") != replace]
        if entry is not None:
            dumped = location_free_dump(entry, mode="json", exclude_none=True)
            position = next(
                (
                    i
                    for i, f in enumerate(config.get(self.MODEL_KEY) or [])
                    if f.get("name") == replace
                ),
                len(fields),
            )
            fields.insert(position, dumped)
        if fields:
            config[self.MODEL_KEY] = fields
        else:
            config.pop(self.MODEL_KEY, None)
        self.model_manager.save(parent, self.model_manager.validate_object(config))
