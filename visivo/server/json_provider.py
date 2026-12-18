from flask.json.provider import DefaultJSONProvider

from visivo.query.json_values import dumps, json_safe


class DriverValueJSONProvider(DefaultJSONProvider):
    """Flask's own provider renders dates as RFC-1123, which Plotly's date
    parser rejects, and raises on bytes, intervals and non-string map keys."""

    default = staticmethod(json_safe)

    def dumps(self, obj, **kwargs):
        kwargs.setdefault("ensure_ascii", self.ensure_ascii)
        kwargs.setdefault("sort_keys", self.sort_keys)
        kwargs.setdefault("default", self.default)
        return dumps(obj, **kwargs)
