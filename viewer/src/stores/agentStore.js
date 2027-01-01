import {
  deleteAgentSession,
  fetchAgentSession,
  listAgentSessionsPage,
  renameAgentSession,
} from '../api/agent';

export const ACTIVE_AGENT_STATES = ['queued', 'running'];
export const isActiveAgentSession = session =>
  Boolean(session) && ACTIVE_AGENT_STATES.includes(session.state);

const POLL_MS = 1000;
const POLL_FAILURES_BEFORE_GIVING_UP = 5;

let pollTimer = null;
let pollTick = null;

const stopTimer = () => {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  pollTick = null;
};

const COLUMN_KEY = 'visivo.agent.columnOpen';

const readColumnOpen = () => {
  try {
    return sessionStorage.getItem(COLUMN_KEY) === 'true';
  } catch {
    return false;
  }
};

const writeColumnOpen = open => {
  try {
    sessionStorage.setItem(COLUMN_KEY, String(open));
  } catch {
    /* unavailable storage: the column just starts closed next time */
  }
};

const WRITES = /^(write|delete)_/;

/** Whether the conversation's last turn changed the draft. */
const lastTurnWrote = session => {
  const turn = session.transcript?.[session.transcript.length - 1];
  const actions = [...(turn?.actions || []), ...(turn?.items || []).map(item => item.action)];
  return actions.some(action => action && WRITES.test(action.tool) && action.outcome !== 'error');
};

const summary = session => {
  const { transcript, ...rest } = session;
  return rest;
};

/**
 * The agent's conversations: the list, the one that is open, and the poll that
 * keeps a running one up to date.
 *
 * App-level so the Conversations page and the agent column show the same
 * conversation. On the page the URL decides which one is open; the column shows
 * whatever this holds.
 */
const createAgentSlice = (set, get) => ({
  agentConversations: [],
  agentNextCursor: null,
  agentQuery: '',
  // 'idle' | 'loading' | 'loaded' | 'error'
  agentListState: 'idle',
  agentSession: null,
  agentPollError: null,
  // The project the open conversation belongs to.
  agentProjectId: undefined,
  // True after "New", so reopening the column does not bring the last one back.
  agentFresh: false,
  agentColumnOpen: readColumnOpen(),
  agentColumnFocus: false,
  // The project page to go back to from the Conversations page.
  agentReturnPath: null,

  setAgentColumnOpen: open => {
    writeColumnOpen(open);
    set({ agentColumnOpen: open, agentColumnFocus: open });
  },

  /** True once after the column was opened by hand, for it to take the keyboard. */
  takeAgentColumnFocus: () => {
    const wanted = get().agentColumnFocus;
    if (wanted) set({ agentColumnFocus: false });
    return wanted;
  },

  setAgentReturnPath: path => set({ agentReturnPath: path }),

  agentLoadConversations: async ({ projectId, query = '' } = {}) => {
    set({ agentQuery: query, agentListState: 'loading' });
    try {
      const page = await listAgentSessionsPage({ projectId, query: query || undefined });
      if (get().agentQuery !== query) return;
      set({
        agentConversations: page.sessions,
        agentNextCursor: page.nextCursor,
        agentListState: 'loaded',
      });
    } catch {
      if (get().agentQuery === query) set({ agentListState: 'error' });
    }
  },

  agentLoadMore: async ({ projectId } = {}) => {
    const { agentNextCursor: cursor, agentQuery: query } = get();
    if (!cursor) return;
    const page = await listAgentSessionsPage({ projectId, query: query || undefined, cursor });
    if (get().agentQuery !== query) return;
    const known = new Set(get().agentConversations.map(c => c.id));
    set({
      agentConversations: [
        ...get().agentConversations,
        ...page.sessions.filter(c => !known.has(c.id)),
      ],
      agentNextCursor: page.nextCursor,
    });
  },

  /** Show `session` and keep it up to date while a turn runs. */
  agentWatch: (session, projectId) => {
    stopTimer();
    set({
      agentSession: session,
      agentPollError: null,
      agentProjectId: projectId,
      agentFresh: false,
    });
    get().agentRemember(session);
    if (!isActiveAgentSession(session)) return;
    let failures = 0;
    const check = async () => {
      try {
        const latest = await fetchAgentSession(session.id, projectId);
        failures = 0;
        if (!latest || get().agentSession?.id !== session.id) return;
        set({ agentSession: latest });
        get().agentRemember(latest);
        if (!isActiveAgentSession(latest)) {
          stopTimer();
          // The agent writes server-side, so nothing here knows the draft moved.
          get().checkCommitStatus?.();
          if (lastTurnWrote(latest)) get()._refreshNamedChildren?.();
        }
      } catch (error) {
        failures += 1;
        if (failures >= POLL_FAILURES_BEFORE_GIVING_UP) {
          stopTimer();
          set({ agentPollError: error.message });
        }
      }
    };
    check();
    pollTick = check;
    pollTimer = setInterval(check, POLL_MS);
  },

  /** Run the poll now, for a push that says something happened. */
  agentPollNow: () => pollTick?.(),

  /** Open a conversation by id. Resolves to it, or null if it is gone. */
  agentOpen: async (sessionId, projectId) => {
    if (get().agentSession?.id === sessionId) return get().agentSession;
    stopTimer();
    set({ agentSession: null, agentPollError: null });
    const session = await fetchAgentSession(sessionId, projectId);
    if (!session) {
      get().agentForget(sessionId);
      return null;
    }
    get().agentWatch(session, projectId);
    return session;
  },

  /** Clear the open conversation, so the next message starts a new one. */
  agentNew: () => {
    stopTimer();
    set({ agentSession: null, agentPollError: null, agentFresh: false });
  },

  /** `agentNew`, because someone asked for an empty conversation. */
  agentStartFresh: () => {
    get().agentNew();
    set({ agentFresh: true });
  },

  agentStopWatching: () => stopTimer(),

  /**
   * Keep the list's row for `session` in step. A new conversation, or one with
   * new activity, moves to the top; opening one leaves it where it is.
   */
  agentRemember: session => {
    const row = summary(session);
    const conversations = get().agentConversations;
    const known = conversations.find(c => c.id === session.id);
    if (known && known.updated_at === row.updated_at) {
      set({ agentConversations: conversations.map(c => (c.id === row.id ? row : c)) });
      return;
    }
    set({ agentConversations: [row, ...conversations.filter(c => c.id !== session.id)] });
  },

  agentForget: sessionId => {
    set({ agentConversations: get().agentConversations.filter(c => c.id !== sessionId) });
  },

  agentRename: async (sessionId, title, projectId) => {
    const renamed = await renameAgentSession(sessionId, title, projectId);
    set({
      agentConversations: get().agentConversations.map(c =>
        c.id === sessionId ? { ...c, title: renamed.title } : c
      ),
    });
    if (get().agentSession?.id === sessionId) {
      set({ agentSession: { ...get().agentSession, title: renamed.title } });
    }
    return renamed;
  },

  agentDelete: async (sessionId, projectId) => {
    await deleteAgentSession(sessionId, projectId);
    get().agentForget(sessionId);
    if (get().agentSession?.id === sessionId) get().agentNew();
  },
});

export default createAgentSlice;
