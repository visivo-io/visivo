import { apiFetch } from './utils';
import { getUrl } from '../contexts/URLContext';

/**
 * What agents have done this session, newest first.
 *
 * Fetchable on purpose. It makes the Agent tab's topic a `poll` like the runs
 * list, so the tab works wherever the API does — including cloud, which has no
 * push channel — rather than only where a socket happens to exist.
 */
export const fetchAgentActions = async ({ projectId, limit } = {}) => {
  const base = getUrl('agentActions', { projectId });
  const url = limit ? `${base}?limit=${limit}` : base;
  const response = await apiFetch(url);
  if (response.status === 200) {
    return (await response.json()).actions;
  }
  throw new Error('Failed to fetch agent actions');
};

/**
 * The project's conversations, newest first, without transcripts.
 *
 * What lets the tab pick up where it left off. A session lives on the server —
 * a DB row in cloud, the serve process's memory locally — and until this was
 * read, a reload lost a conversation that was sitting there the whole time.
 */
export const listAgentSessions = async ({ projectId } = {}) => {
  const response = await apiFetch(getUrl('agentSessions', { projectId }));
  if (response.status === 200) return (await response.json()).sessions || [];
  throw new Error('Failed to list agent sessions');
};

/** Upload one file for the next message. Resolves to `{id, name, content_type, size}`. */
export const uploadAgentAttachment = async ({ projectId, file }) => {
  const form = new FormData();
  form.append('file', file, file.name);
  const response = await apiFetch(getUrl('agentAttachments', { projectId }), {
    method: 'POST',
    body: form,
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 201) return body;
  throw new Error(body.error || `Could not attach ${file.name}`);
};

/**
 * Start a run of the built-in loop. Returns the session immediately — the loop
 * runs in the background, because a model call takes as long as it takes and a
 * request that waits for one times out in a proxy somebody else configured.
 *
 * Two refusals are ordinary rather than exceptional, so they come back as
 * values: 409 when a loop is already running (one at a time — two editing the
 * same draft tier would interleave), and 400 `configure_agent` when no API key
 * is set, which is the first-run case and carries its own instructions.
 */
export const startAgentSession = async ({
  projectId,
  prompt,
  model,
  sessionId,
  startedOn,
  attachments,
} = {}) => {
  const response = await apiFetch(getUrl('agentSessions', { projectId }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      ...(model ? { model } : {}),
      // Continues the conversation. Absent starts a new one.
      ...(sessionId ? { session_id: sessionId } : {}),
      ...(!sessionId && startedOn ? { started_on: startedOn } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 201) return { session: body };
  // `session` is null when the running turn is someone else's.
  if (response.status === 409) {
    return { busy: { session: body.session || null, message: body.error } };
  }
  if (response.status === 400 && body.action === 'configure_agent') {
    return { unconfigured: body.error };
  }
  // The account cannot spend any more right now. Not a failure to fix, so it
  // reads as its own outcome rather than a generic error.
  //
  // `limit` says WHICH ceiling stopped it, and the two have different fixes:
  // `no_credit` is a balance that does not reset and has to be topped up,
  // while an account or user limit is a per-period cap to wait out or raise.
  // Carried through rather than dropped, because "it resets on the 14th" is a
  // promise nothing keeps for an empty balance.
  if (response.status === 429 && body.action === 'inference_limit_reached') {
    return { limitReached: body.error, limitReason: body.limit };
  }
  // The conversation was evicted. The caller starts a new one deliberately
  // rather than appearing to continue something that is gone.
  if (response.status === 404 && body.action === 'agent_session_gone') {
    return { sessionGone: body.error };
  }
  throw new Error(body.error || 'Failed to start the agent');
};

/**
 * One page of the person's conversations, most recently active first.
 * `query` matches titles and the person's own messages; `cursor` is the
 * `nextCursor` of the page before.
 */
export const listAgentSessionsPage = async ({ projectId, query, cursor, limit } = {}) => {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  const base = getUrl('agentSessions', { projectId });
  const url = params.toString() ? `${base}?${params}` : base;
  const response = await apiFetch(url);
  if (response.status !== 200) throw new Error('Failed to list conversations');
  const body = await response.json();
  return { sessions: body.sessions || [], nextCursor: body.next_cursor || null };
};

export const fetchAgentSession = async (sessionId, projectId) => {
  const response = await apiFetch(getUrl('agentSession', { projectId, sessionId }));
  if (response.status === 200) return await response.json();
  if (response.status === 404) return null;
  throw new Error('Failed to read the agent session');
};

export const cancelAgentSession = async (sessionId, projectId) => {
  const response = await apiFetch(getUrl('agentSessionCancel', { projectId, sessionId }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (response.status === 200) return await response.json();
  throw new Error('Failed to stop the agent');
};

export const renameAgentSession = async (sessionId, title, projectId) => {
  const response = await apiFetch(getUrl('agentSession', { projectId, sessionId }), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 200) return body;
  throw new Error(body.error || 'Failed to rename the conversation');
};

export const deleteAgentSession = async (sessionId, projectId) => {
  const response = await apiFetch(getUrl('agentSession', { projectId, sessionId }), {
    method: 'DELETE',
  });
  if (response.status === 204 || response.status === 404) return;
  throw new Error('Failed to delete the conversation');
};
