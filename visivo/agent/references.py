"""Links from a reply to the objects and runs it talks about.

The agent writes ``[label](visivo:<type>/<name>)``; ``visivo:run/<id>`` names a
run. A bare ``visivo:<type>/<name>`` the model writes without the link syntax
is read as a link labelled with the name. A link alone in its paragraph is a
block reference, which a viewer may show as the object itself; anywhere else it
is inline. A link to something that
does not exist is replaced by its label, so a viewer never draws a dead card.
"""

import re
from urllib.parse import quote, unquote

from visivo.server.rename_service import TYPE_TO_MANAGER

SCHEME = "visivo:"
RUN = "run"

_LINK = re.compile(
    r"!?\[(?P<label>[^\[\]\n]+)\]\(\s*<?visivo:(?P<type>[a-z_]+)/(?P<name>[^)>\n]+?)>?\s*\)"
)
_BARE = re.compile(r"(?<![\w/])visivo:(?P<type>[a-z_]+)/(?P<name>[^\s()<>\[\]`]+)")
_TRAILING = ".,;:!?'\""
_CODE = re.compile(r"(```.*?(?:```|\Z)|`[^`\n]*`)", re.S)


def types():
    return {key[:-1] for key in TYPE_TO_MANAGER} | {RUN}


def href(type_, name):
    return f"{SCHEME}{type_}/{quote(name, safe='')}"


def exists_in(app):
    """``exists(type, name)`` against the managers the agent's tools use."""

    def exists(type_, name):
        if type_ == RUN:
            manager = getattr(app, "run_manager", None)
            return manager is not None and manager.get(name) is not None
        manager = getattr(app, TYPE_TO_MANAGER.get(f"{type_}s", ""), None)
        if manager is None:
            return False
        try:
            return manager.get(name) is not None
        except Exception:
            return False

    return exists


def _is_block(text, start, end):
    line_start = text.rfind("\n", 0, start) + 1
    line_end = text.find("\n", end)
    line_end = len(text) if line_end == -1 else line_end
    if text[line_start:start].strip() or text[end:line_end].strip():
        return False
    before = text[: max(line_start - 1, 0)].rsplit("\n", 1)[-1] if line_start else ""
    after = text[line_end + 1 :].split("\n", 1)[0] if line_end < len(text) else ""
    return not before.strip() and not after.strip()


def check(text, exists):
    """``(text, refs)``: ``text`` with dead links replaced by their labels, and
    each live reference as ``{type, name, block}`` in the order written."""
    if not text or SCHEME not in text:
        return text, []
    text = "".join(
        segment if index % 2 else _BARE.sub(_bare_to_link, segment)
        for index, segment in enumerate(_CODE.split(text))
    )
    known = types()
    refs = []
    out = []
    offset = 0
    for index, segment in enumerate(_CODE.split(text)):
        out.append(segment if index % 2 else _resolve(segment, text, offset, known, exists, refs))
        offset += len(segment)
    return "".join(out), refs


def _bare_to_link(match):
    before = match.string[: match.start()].rstrip(" ")
    if before.endswith(("(", "<")):
        return match[0]
    name = match["name"].rstrip(_TRAILING)
    rest = match["name"][len(name) :]
    if not name:
        return match[0]
    return f"[{unquote(name)}](visivo:{match['type']}/{name}){rest}"


def _resolve(segment, whole, offset, known, exists, refs):
    pieces = []
    cursor = 0
    for match in _LINK.finditer(segment):
        type_ = match["type"]
        name = unquote(match["name"].strip())
        pieces.append(segment[cursor : match.start()])
        cursor = match.end()
        if type_ in known and exists(type_, name):
            block = _is_block(whole, offset + match.start(), offset + match.end())
            refs.append({"type": type_, "name": name, "block": block})
            pieces.append(f"[{match['label']}]({href(type_, name)})")
        else:
            pieces.append(match["label"])
    pieces.append(segment[cursor:])
    return "".join(pieces)


def check_turn(answer, items, exists):
    """Check the final answer and every text item of a turn's timeline.

    Returns ``(answer, items, refs)``; ``refs`` is collected from the items when
    there are any, since the final answer is the last of them.
    """
    answer, answer_refs = check(answer, exists)
    checked = []
    refs = []
    for item in items or []:
        if item.get("kind") == "text":
            text, found = check(item.get("text"), exists)
            refs.extend(found)
            item = {**item, "text": text}
        checked.append(item)
    return answer, checked, refs if checked else answer_refs
