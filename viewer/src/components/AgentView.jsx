import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PiArrowLeft } from 'react-icons/pi';
import { useSearchParams } from 'react-router-dom';
import useStore from '../stores/store';
import AgentPrompt from './AgentPrompt';
import { fetchAgentActions } from '../api/agent';
import { subscribe, canDeliver } from '../events/eventSource';
import { AGENT_ACTIONS } from '../events/topics';
import AgentToolCalls from './AgentToolCalls';
import AgentOwnClient from './AgentOwnClient';
import { useViewerNavigate } from '../hooks/useViewerNavigate';
import { useConversationRoute } from './agent/useConversationRoute';
import ConversationList from './agent/ConversationList';
import { useContainerWidth } from './agent/useContainerWidth';
import { AgentEmbedContext } from './agent/embeds/AgentEmbedContext';
import {
  FIRST_SESSION_PARAM,
  firstSessionPending,
  firstSessionPrompt,
  markFirstSessionStarted,
} from './onboarding/firstSession';

/**
 * The Agent tab: any calls an external MCP client made, then the conversation
 * with the built-in loop, with its prompt box last.
 *
 * The loop's calls already sit under the turn that made them, so only calls the
 * server attributes to MCP are listed here, grouped the same way. Calls with no
 * attribution — the cloud runner's — are the loop's and are never repeated.
 *
 * Subscribed through the event-source seam rather than a timer of its own, so
 * when `visivo serve` starts emitting on its socket this view does not change.
 */

function ExternalCalls({ actions }) {
  return (
    <section
      aria-labelledby="agent-external-calls-heading"
      className="bg-white border border-gray-200 rounded-lg p-4 mb-4"
      data-testid="agent-external-calls"
    >
      <div className="rounded-md bg-gray-50 p-3 text-sm text-gray-800">
        <h2
          id="agent-external-calls-heading"
          className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400"
        >
          External MCP calls
        </h2>
        <AgentToolCalls actions={actions} />
      </div>
    </section>
  );
}

function FirstSession({ source }) {
  const navigate = useViewerNavigate();
  return (
    <section
      aria-labelledby="agent-first-session-heading"
      className="bg-white border border-gray-200 rounded-lg p-4 mb-4"
      data-testid="agent-first-session"
    >
      <h2 id="agent-first-session-heading" className="text-base font-semibold text-gray-900">
        Your first session
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        The agent checks <strong>{source}</strong>, shares a few findings, and asks what you want to
        know. Then it builds your first dashboard as a draft. Nothing is committed until you commit
        it.
      </p>
      <p className="mt-2 text-xs text-gray-500">
        This uses AI credits. Without credits or your own API key, the session waits until you add
        them.
      </p>
      <button
        type="button"
        onClick={() => navigate('/workspace/exploration')}
        className="mt-2 text-sm font-medium text-primary hover:underline"
        data-testid="agent-first-session-stop"
      >
        Stop and do it myself
      </button>
    </section>
  );
}

const CONVERSATIONS_PAGE = { label: 'Conversations', path: '/agent' };
// Below this the list and the conversation take turns: a phone, or the agent
// column at the side of the app.
export const NARROW_WIDTH = 720;

// What a reply may show in place. Wide, every kind of object. Narrow, only
// what costs no query: a run's state and a dashboard's picture.
const MAX_LIVE_CARDS = 6;
const WIDE_CARDS = new Set(['chart', 'table', 'insight', 'model', 'dashboard', 'run']);
const NARROW_CARDS = new Set(['dashboard', 'run']);

export const embedPolicy = narrow => {
  const kinds = narrow ? NARROW_CARDS : WIDE_CARDS;
  return { embed: ref => kinds.has(ref.type), maxLive: MAX_LIVE_CARDS, exclude: [] };
};

/**
 * The Conversations page: the person's conversations on this project beside
 * the open one. The layout follows the page's own width, not the window's, so
 * the same component fits the agent column.
 */
const AgentView = ({ layout } = {}) => {
  const [searchParams] = useSearchParams();
  const firstSource = searchParams.get(FIRST_SESSION_PARAM);
  // Read once: after the first message goes, a reload resumes the session
  // instead of sending it again.
  const [autoSend] = useState(() =>
    firstSessionPending(firstSource) ? firstSessionPrompt(firstSource) : null
  );

  const projectId = useStore(state => state.project?.id);
  const { conversationId, ready, openConversation, startNew, onConversationStarted } =
    useConversationRoute();
  const conversations = useStore(state => state.agentConversations);
  const listState = useStore(state => state.agentListState);
  const nextCursor = useStore(state => state.agentNextCursor);
  const openSession = useStore(state => state.agentSession);
  const agentLoadConversations = useStore(state => state.agentLoadConversations);
  const agentLoadMore = useStore(state => state.agentLoadMore);
  const agentRename = useStore(state => state.agentRename);
  const agentDelete = useStore(state => state.agentDelete);
  const [listError, setListError] = useState(null);

  const page = useRef(null);
  const width = useContainerWidth(page);
  const narrow = layout ? layout === 'narrow' : width < NARROW_WIDTH;
  const [showList, setShowList] = useState(false);
  const cards = useMemo(() => embedPolicy(narrow), [narrow]);
  useEffect(() => setShowList(false), [conversationId]);

  const act = async work => {
    setListError(null);
    try {
      await work();
    } catch (failure) {
      setListError(failure.message);
    }
  };
  const onDelete = id =>
    act(async () => {
      await agentDelete(id, projectId);
      if (id === conversationId) startNew();
    });
  const onRename = (id, title) => act(() => agentRename(id, title, projectId));
  const topic = useMemo(() => AGENT_ACTIONS(fetchAgentActions, projectId), [projectId]);
  const [actions, setActions] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!canDeliver(topic)) {
      // A dist build has no server for an agent to have worked through.
      setActions([]);
      return undefined;
    }
    let current = true;

    // Fetched once directly before subscribing, because the seam swallows a
    // failed poll on purpose — "a failed poll is not a failed subscription".
    // That is right for keeping a live view alive, but it means an unreachable
    // server and an empty log look identical, and they mean opposite things.
    // The first read is the one that can tell them apart.
    fetchAgentActions({ projectId })
      .then(fetched => current && setActions(fetched))
      .catch(() => current && setError('Could not read external MCP activity.'));

    const unsubscribe = subscribe(topic, fetched => {
      if (!current) return;
      setActions(fetched);
      setError(null);
    });

    return () => {
      current = false;
      unsubscribe();
    };
  }, [topic, projectId]);

  // The log is newest first; a group of calls reads in the order they happened.
  const external = (actions || []).filter(action => action.source === 'mcp').reverse();

  const list = (
    <ConversationList
      conversations={conversations}
      openId={openSession?.id}
      listState={listState}
      hasMore={Boolean(nextCursor)}
      onSearch={query => agentLoadConversations({ projectId, query })}
      onLoadMore={() => act(() => agentLoadMore({ projectId }))}
      onOpen={openConversation}
      onNew={startNew}
      onRename={onRename}
      onDelete={onDelete}
    />
  );

  const conversation = (
    <div className="min-h-full p-6">
      <div className="mb-4 flex items-center gap-2">
        {narrow && (
          <button
            type="button"
            onClick={() => setShowList(true)}
            aria-label="Conversations"
            className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
            data-testid="conversations-back"
          >
            <PiArrowLeft size={16} />
          </button>
        )}
        <h2 className="truncate text-base font-semibold text-gray-900" data-testid="conversation-title">
          {openSession?.title || openSession?.prompt || 'New conversation'}
        </h2>
      </div>
      {error && (
        <p className="mb-4 text-sm text-highlight-700" data-testid="agent-view-error">
          {error}
        </p>
      )}
      {listError && (
        <p className="mb-4 text-sm text-highlight-700" data-testid="conversations-action-error">
          {listError}
        </p>
      )}
      {firstSource && <FirstSession source={firstSource} />}
      {external.length > 0 && <ExternalCalls actions={external} />}
      <AgentEmbedContext.Provider value={cards}>
        <AgentPrompt
          autoSend={autoSend}
          onAutoSent={markFirstSessionStarted}
          ready={ready}
          startedOn={CONVERSATIONS_PAGE}
          onConversationStarted={onConversationStarted}
          onStartNew={startNew}
          onOpenConversation={openConversation}
        />
      </AgentEmbedContext.Provider>
      {canDeliver(topic) && <AgentOwnClient />}
    </div>
  );

  return (
    <div
      ref={page}
      className="flex min-h-[calc(100vh-3.5rem)] bg-gray-50"
      data-testid="conversations-page"
      data-layout={narrow ? 'narrow' : 'wide'}
    >
      <h1 className="sr-only">Agent</h1>
      {narrow ? (
        <div className="min-w-0 flex-1 overflow-y-auto">{showList ? list : conversation}</div>
      ) : (
        <>
          <div className="w-72 shrink-0 border-r border-gray-200">{list}</div>
          <div className="min-w-0 flex-1 overflow-y-auto">{conversation}</div>
        </>
      )}
    </div>
  );
};

export default AgentView;
