"""Validate field access in Visivo references before resolving them as SQL."""

import re

from visivo.query.patterns import (
    CONTEXT_STRING_REF_PATTERN_COMPILED,
    EXTERNAL_PROPERTY_PATH_PATTERN_COMPILED,
    NAME_REGEX,
)

_FIELD_INSIDE_REF = re.compile(
    rf"\$\{{\s*ref\(\s*(?P<name>[{NAME_REGEX}]+?)\s*(?P<path>(?:\.\w+)+)\s*\)\s*\}}"
)


def validate_field_reference_syntax(expression: str) -> str:
    for match in CONTEXT_STRING_REF_PATTERN_COMPILED.finditer(expression):
        if match.group("property_path"):
            continue
        accessor = EXTERNAL_PROPERTY_PATH_PATTERN_COMPILED.match(expression, match.end())
        if accessor:
            reference = match.group(0)
            path = accessor.group("path")
            corrected = reference[:-1].rstrip() + path + "}"
            raise ValueError(
                f"Invalid field reference '{reference}{path}': put the field accessor "
                f"inside the reference braces. Use '{corrected}'."
            )
    inside = _FIELD_INSIDE_REF.search(expression)
    if inside:
        corrected = f"${{ref({inside.group('name')}){inside.group('path')}}}"
        raise ValueError(
            f"Invalid field reference '{inside.group(0)}': the field goes after the "
            f"reference's parentheses, not inside them. Use '{corrected}'."
        )
    return expression
