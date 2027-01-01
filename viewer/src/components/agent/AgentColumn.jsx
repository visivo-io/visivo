import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMediaQuery, useTheme } from '@mui/material';
import { PiChatsCircle, PiPlus, PiX } from 'react-icons/pi';
import useStore from '../../stores/store';
import { isActiveAgentSession } from '../../stores/agentStore';
import { viewerPath } from '../../contexts/viewerBase';
import useEscapeToClose from '../../hooks/useEscapeToClose';
import AgentPrompt from '../AgentPrompt';
import { AgentEmbedContext } from './embeds/AgentEmbedContext';
import { embedPolicy } from './embeds/embedPolicy';
import { conversationPath } from './useConversationRoute';
import { agentPage } from './agentPage';

const CARDS = embedPolicy(true);
const BUTTON =
  'rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

/**
 * Settles which conversation the column shows: the one already open, else the
 * one still running, else the newest.
 */
const useColumnConversation = () => {
  const project = useStore(state => state.project);
  const projectId = project?.id;
  const loaded = Boolean(project);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!loaded) return undefined;
    let current = true;
    setReady(false);
    const settle = async () => {
      const store = useStore.getState();
      if (store.agentProjectId !== projectId) store.agentNew();
      else if (store.agentSession || store.agentFresh) return;
      await store.agentLoadConversations({ projectId });
      const { agentConversations, agentSession } = useStore.getState();
      if (!current || agentSession) return;
      const newest = agentConversations.find(isActiveAgentSession) || agentConversations[0];
      if (newest) await store.agentOpen(newest.id, projectId);
    };
    settle()
      .catch(() => {})
      .finally(() => current && setReady(true));
    return () => {
      current = false;
    };
  }, [loaded, projectId]);

  return { projectId, ready };
};

/** The agent beside the page: a column on a wide window, a sheet over a narrow one. */
const AgentColumn = ({ onClose }) => {
  const location = useLocation();
  const theme = useTheme();
  const sheet = useMediaQuery(theme.breakpoints.down('md'));
  const { projectId, ready } = useColumnConversation();
  const session = useStore(state => state.agentSession);
  const agentStartFresh = useStore(state => state.agentStartFresh);
  const agentOpen = useStore(state => state.agentOpen);
  const [error, setError] = useState(null);

  const close = () => {
    onClose();
    document.querySelector('[data-testid="top-nav-agent"]')?.focus();
  };
  useEscapeToClose(sheet, close);

  // Only when someone just opened it: a reload restores the column without
  // taking the keyboard from the page.
  useEffect(() => {
    if (!useStore.getState().takeAgentColumnFocus()) return;
    document.getElementById('agent-prompt-input')?.focus({ preventScroll: true });
  }, []);

  const openConversation = async id => {
    setError(null);
    try {
      if (!(await agentOpen(id, projectId))) setError('That conversation is no longer available.');
    } catch (failure) {
      setError(failure.message);
    }
  };

  return (
    <aside
      aria-label="Agent"
      data-testid="agent-column"
      data-layout={sheet ? 'sheet' : 'column'}
      className={`flex flex-col border-l border-gray-200 bg-gray-50 ${
        sheet
          ? 'fixed bottom-0 right-0 top-[54px] z-40 w-full shadow-xl sm:w-[380px]'
          : 'sticky top-14 h-[calc(100vh-3.5rem)] w-[380px] shrink-0'
      }`}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-gray-200 bg-white py-1.5 pl-3 pr-2">
        <h2
          className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900"
          data-testid="agent-column-title"
        >
          {session?.title || session?.prompt || 'New conversation'}
        </h2>
        <Link
          to={viewerPath(conversationPath(session?.id))}
          aria-label="Conversations"
          title="Conversations"
          className={BUTTON}
        >
          <PiChatsCircle size={17} />
        </Link>
        <button
          type="button"
          onClick={agentStartFresh}
          aria-label="New conversation"
          title="New conversation"
          className={BUTTON}
        >
          <PiPlus size={17} />
        </button>
        <button
          type="button"
          onClick={close}
          aria-label="Close the agent"
          title="Close the agent"
          className={BUTTON}
        >
          <PiX size={17} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && (
          <p className="mb-3 text-sm text-highlight-700" data-testid="agent-column-error">
            {error}
          </p>
        )}
        <AgentEmbedContext.Provider value={CARDS}>
          <AgentPrompt
            ready={ready}
            startedOn={agentPage(location)}
            onStartNew={agentStartFresh}
            onOpenConversation={openConversation}
          />
        </AgentEmbedContext.Provider>
      </div>
    </aside>
  );
};

export default AgentColumn;
