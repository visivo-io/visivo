"""A conversation with the built-in loop, and the handle to stop it.

Mirrors ``RunManager``: the caller creates a session, a daemon thread executes
it, and the client polls. A loop that talks to a model for a minute cannot hold
an HTTP request open, and the viewer already knows how to poll a run.

The cancel handle is what makes this more than a status dict. "A running loop
the user cannot stop is not shippable" is the ticket's wording, and a flag the
loop checks between turns is not the same thing — the wait is inside a model
call, which is exactly where someone presses stop.

## A session is a conversation, not a request

Each turn is answered with the whole history in front of the model, so "now add
a chart to that" means something. Without it every prompt starts from nothing
and the agent is a one-shot tool wearing a chat box.

History is pydantic-ai's own message objects, kept as they came back rather
than re-derived from our transcript: the model has to be given exactly the turn
it produced — including tool calls and their results — or it re-runs work it
already did.
"""

import base64
import json
import threading
import uuid
from datetime import datetime
from enum import Enum

MAX_SESSIONS = 50
DEFAULT_PAGE = 20
MAX_PAGE = 100
TITLE_LENGTH = 60
MAX_TITLE_LENGTH = 200
STARTED_ON_KEYS = ("type", "name", "label", "path")
STARTED_ON_MAX_LENGTH = 200


def title_from(prompt):
    """A conversation's first title: the first line of its first message, cut
    at a word near ``TITLE_LENGTH`` characters."""
    lines = [line for line in (prompt or "").splitlines() if line.strip()]
    if not lines:
        return None
    text = " ".join(lines[0].split())
    if len(text) <= TITLE_LENGTH:
        return text
    cut = text[:TITLE_LENGTH]
    space = cut.rfind(" ")
    if space >= TITLE_LENGTH // 2:
        cut = cut[:space]
    return cut.rstrip(" ,.;:-") + "…"


def clean_title(value):
    """A title someone typed, or ``None`` if there is nothing in it."""
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())[:MAX_TITLE_LENGTH]
    return text or None


def encode_cursor(at, session_id):
    raw = json.dumps({"at": at, "id": session_id}).encode()
    return base64.urlsafe_b64encode(raw).decode()


def decode_cursor(cursor):
    """``(at, id)`` from a cursor, or ``None`` if it is not one of ours."""
    try:
        value = json.loads(base64.urlsafe_b64decode(cursor.encode()))
        return str(value["at"]), str(value["id"])
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def page_size(value):
    try:
        return max(1, min(int(value), MAX_PAGE))
    except (TypeError, ValueError):
        return DEFAULT_PAGE


def clean_started_on(value):
    """The page a conversation started on, as the client described it.

    Kept to a few short strings: it is shown in a list, never interpreted.
    """
    if not isinstance(value, dict):
        return None
    cleaned = {
        key: value[key][:STARTED_ON_MAX_LENGTH]
        for key in STARTED_ON_KEYS
        if isinstance(value.get(key), str) and value[key].strip()
    }
    return cleaned or None


class SessionState(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


FINISHED = (SessionState.SUCCEEDED, SessionState.FAILED, SessionState.CANCELLED)


class Session:
    def __init__(self, session_id, prompt, started_on=None):
        self.id = session_id
        self.prompt = prompt
        self.title = title_from(prompt)
        self.started_on = clean_started_on(started_on)
        self.state = SessionState.QUEUED
        self.output = None
        self.error = None
        self.created_at = datetime.now()
        self.updated_at = self.created_at
        self._cancel = None
        # Why it failed, when "why" is something a reader can act on rather
        # than a bug. Mirrors the action codes the endpoints already return, so
        # the tab has one branch for a limit however it was hit.
        self.action = None
        # pydantic-ai's own message objects, for the model.
        self.history = []
        # What a person reads. Kept separately because the two answer different
        # questions: the model needs its own tool calls replayed verbatim, a
        # reader needs to know who said what.
        self.transcript = []

    def say(self, role, text, actions=None, pending=False, items=None):
        """Add to what a person reads.

        An agent turn carries the tool calls it made, so the answer can be read
        next to the work rather than beside an undated list that may also hold
        an MCP client's.

        ``pending`` marks the entry as a turn still in flight, so the tab can
        render work in progress rather than a minute of "Thinking…" followed by
        everything at once.
        """
        entry = {
            "role": role,
            "text": text,
            "at": datetime.now().isoformat(),
            "actions": list(actions or []),
            "pending": pending,
            "items": list(items or []),
        }
        self.transcript.append(entry)
        return entry

    def progress(self, text=None, actions=None, items=None):
        """Update the turn in flight, starting one if there is not one yet."""
        entry = self.in_flight()
        if entry is None:
            entry = self.say("agent", text or "", actions=actions, pending=True, items=items)
            return entry
        if text is not None:
            entry["text"] = text
        if actions is not None:
            entry["actions"] = list(actions)
        if items is not None:
            entry["items"] = list(items)
        return entry

    def in_flight(self):
        """The turn being worked on, or ``None``."""
        if self.transcript and self.transcript[-1].get("pending"):
            return self.transcript[-1]
        return None

    def settle(self, text=None, actions=None):
        """Fold in the final answer and stop calling the turn pending.

        Called on every exit path, cancellation included.
        """
        entry = self.in_flight()
        if entry is None:
            return None
        if text:
            entry["text"] = text
        if actions is not None:
            entry["actions"] = list(actions)
        entry["pending"] = False
        return entry

    def matches(self, query):
        needle = query.casefold()
        if self.title and needle in self.title.casefold():
            return True
        return any(
            entry["role"] == "user" and needle in entry["text"].casefold()
            for entry in self.transcript
        )

    def to_dict(self, with_transcript=True):
        payload = {
            "id": self.id,
            "state": self.state.value,
            "prompt": self.prompt,
            "title": self.title,
            "started_on": self.started_on,
            "owner": None,
            "output": self.output,
            "error": self.error,
            "action": self.action,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
            "turns": len(self.transcript),
        }
        if with_transcript:
            payload["transcript"] = list(self.transcript)
        return payload


class SessionManager:
    _instance = None
    _instance_lock = threading.Lock()

    def __new__(cls):
        if cls._instance is None:
            with cls._instance_lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._init()
        return cls._instance

    def _init(self):
        self._sessions = {}
        self._order = []
        self._lock = threading.Lock()

    @classmethod
    def instance(cls):
        return cls()

    def create(self, prompt, started_on=None):
        session = Session(str(uuid.uuid4()), prompt, started_on=started_on)
        session.say("user", prompt)
        with self._lock:
            self._sessions[session.id] = session
            self._order.append(session.id)
            while len(self._order) > MAX_SESSIONS:
                self._sessions.pop(self._order.pop(0), None)
        return session

    def get(self, session_id):
        with self._lock:
            return self._sessions.get(session_id)

    def list(self, limit=DEFAULT_PAGE):
        """Most recently active first, without transcripts."""
        return self.page(limit=limit)["sessions"]

    def page(self, query=None, cursor=None, limit=DEFAULT_PAGE):
        """One page of the list, most recently active first.

        ``query`` matches the title and the person's own messages. ``cursor``
        is the ``next_cursor`` of the page before.
        """
        after = decode_cursor(cursor) if cursor else None
        with self._lock:
            ordered = sorted(
                self._sessions.values(),
                key=lambda session: (session.updated_at.isoformat(), session.id),
                reverse=True,
            )
            if query:
                ordered = [session for session in ordered if session.matches(query)]
            if after:
                ordered = [
                    session
                    for session in ordered
                    if (session.updated_at.isoformat(), session.id) < after
                ]
            chunk = ordered[:limit]
            more = len(ordered) > limit
            last = chunk[-1] if chunk else None
            return {
                "sessions": [session.to_dict(with_transcript=False) for session in chunk],
                "next_cursor": (
                    encode_cursor(last.updated_at.isoformat(), last.id) if more else None
                ),
            }

    def rename(self, session_id, title):
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.title = title
            return session

    def delete(self, session_id):
        """Stop the conversation's turn if one is running, then forget it."""
        if self.get(session_id) is None:
            return False
        self.cancel(session_id)
        with self._lock:
            self._sessions.pop(session_id, None)
            if session_id in self._order:
                self._order.remove(session_id)
        return True

    def add_turn(self, session_id, prompt):
        """Continue an existing conversation. Returns the session, or None if
        it has been evicted — a caller must not silently start a new one under
        an id the user thinks they are still talking to."""
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.prompt = prompt
            session.output = None
            session.error = None
            session.state = SessionState.QUEUED
            session.updated_at = datetime.now()
            session.say("user", prompt)
            return session

    def remember(self, session_id, history, answer, actions=None):
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            session.history = history
            if session.settle(answer, actions=actions) is None and answer:
                session.say("agent", answer, actions=actions)

    def progress(self, session_id, text=None, actions=None, items=None):
        """Report what the turn in flight has done so far.

        Dropped rather than raised if the session is gone or already settled:
        progress must never be able to fail a turn.
        """
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None or session.state in FINISHED:
                return None
            session.progress(text=text, actions=actions, items=items)
            session.updated_at = datetime.now()
            return session

    def settle(self, session_id, text=None, actions=None):
        """Stop calling the turn in flight pending, whatever ended it."""
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.settle(text, actions=actions)
            return session

    def active(self):
        with self._lock:
            return [s for s in self._sessions.values() if s.state not in FINISHED]

    def set_state(self, session_id, state, output=None, error=None, action=None):
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            session.state = state
            session.updated_at = datetime.now()
            if output is not None:
                session.output = output
            if error is not None:
                session.error = error
            if action is not None:
                session.action = action

    def attach_cancel(self, session_id, cancel):
        """Registered BEFORE the loop starts. Registering after would leave a
        window where the session is running and Stop does nothing."""
        with self._lock:
            session = self._sessions.get(session_id)
            if session is not None:
                session._cancel = cancel

    def cancel(self, session_id):
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return False
            if session.state in FINISHED:
                return False
            cancel = session._cancel
        if cancel is None:
            # Queued but not yet attached: mark it so the thread sees the
            # decision when it gets there rather than starting anyway.
            self.set_state(session_id, SessionState.CANCELLED)
            return True
        cancel()
        return True

    def was_cancelled(self, session_id):
        session = self.get(session_id)
        return session is not None and session.state == SessionState.CANCELLED
