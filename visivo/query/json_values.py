"""The one encoder for values a database driver returns.

Anything that writes query results as JSON — Flask, the cloud runner, the
agent, artifacts on disk — goes through here, so a column type that works on
one surface works on all of them.
"""

import base64
import dataclasses
import datetime
import json
import math
from decimal import Decimal


def json_safe(value):
    """``value`` as plain JSON types, at any depth. Never raises for a type it
    does not know: that becomes its string form.

    Temporal values become ISO-8601, NaN and infinity ``None`` (JSON has
    neither), decimals numbers, and bytes base64.
    """
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {_key(key): json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [json_safe(item) for item in value]
    if isinstance(value, Decimal):
        return _number(value)
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return base64.b64encode(bytes(value)).decode("ascii")
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return json_safe(dataclasses.asdict(value))
    if hasattr(value, "tolist"):
        return json_safe(value.tolist())
    return str(value)


def dumps(value, **kwargs) -> str:
    """``json.dumps`` that accepts any driver value and always emits valid JSON."""
    kwargs.setdefault("default", json_safe)
    try:
        return json.dumps(value, allow_nan=False, **kwargs)
    except (TypeError, ValueError):
        # ``default`` is never asked about dict keys or NaN.
        return json.dumps(json_safe(value), allow_nan=False, **kwargs)


def _number(value: Decimal):
    if not value.is_finite():
        return None
    if value == value.to_integral_value():
        return int(value)
    return float(value)


def _key(key):
    if isinstance(key, str):
        return key
    safe = json_safe(key)
    return safe if isinstance(safe, str) else json.dumps(safe)
