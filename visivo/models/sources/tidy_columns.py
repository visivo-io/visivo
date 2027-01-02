"""Plain column names for file sources whose headers were written for people."""

import re
import unicodedata


def tidy_column_name(name: str) -> str:
    """``Status (checked Nov 3)`` -> ``status_checked_nov_3``: lowercase ASCII
    words joined by underscores, so the column can be named in SQL unquoted."""
    ascii_name = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode()
    tidy = re.sub(r"[^0-9a-zA-Z]+", "_", ascii_name).strip("_").lower() or "column"
    return f"_{tidy}" if tidy[0].isdigit() else tidy


def tidy_column_names(names):
    """Tidy each name, numbering repeats (``pay``, ``pay_2``) so none collide."""
    taken, result = set(), []
    for name in names:
        base = tidy_column_name(name)
        tidy, n = base, 2
        while tidy in taken:
            tidy, n = f"{base}_{n}", n + 1
        taken.add(tidy)
        result.append(tidy)
    return result


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def select_list(connection, reader_sql: str, tidy: bool, geometry_as_text: bool = False) -> str:
    """The projection for a view over ``reader_sql``: ``*``, or every column by name.

    ``tidy`` renames each column to its tidy name. ``geometry_as_text`` reads a geometry
    column as WKT, because query results hold no binary values."""
    if not tidy and not geometry_as_text:
        return "*"
    described = connection.execute(f"DESCRIBE SELECT * FROM {reader_sql}").fetchall()
    names = [row[0] for row in described]
    geometry = [geometry_as_text and row[1].startswith("GEOMETRY") for row in described]
    if not tidy and not any(geometry):
        return "*"
    return ", ".join(
        f"{f'CAST({_quote(name)} AS VARCHAR)' if is_geometry else _quote(name)} AS {_quote(new)}"
        for name, new, is_geometry in zip(
            names, tidy_column_names(names) if tidy else names, geometry
        )
    )
