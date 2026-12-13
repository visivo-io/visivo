import { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import useStore from '../../stores/store';
import { isActiveAgentSession } from '../../stores/agentStore';
import { useViewerNavigate } from '../../hooks/useViewerNavigate';
import { FIRST_SESSION_PARAM } from '../onboarding/firstSession';

export const AGENT_PATH = '/agent';
export const conversationPath = id => (id ? `${AGENT_PATH}/${id}` : AGENT_PATH);

/**
 * Which conversation the agent page shows, from its URL.
 *
 * `/agent/<id>` opens that conversation. `/agent` with nothing else opens the
 * one still running, if any, and otherwise the newest. "New" and the
 * onboarding first session open an empty one.
 *
 * Returns `ready` (the URL has been resolved), `openConversation(id)`,
 * `startNew()` and `onConversationStarted` for the prompt box.
 */
export const useConversationRoute = () => {
  const { conversationId } = useParams();
  const location = useLocation();
  const navigate = useViewerNavigate();
  const projectId = useStore(state => state.project?.id);
  const listState = useStore(state => state.agentListState);
  const agentOpen = useStore(state => state.agentOpen);
  const agentNew = useStore(state => state.agentNew);
  const agentLoadConversations = useStore(state => state.agentLoadConversations);
  const [ready, setReady] = useState(false);
  const fresh =
    Boolean(location.state?.newConversation) ||
    new URLSearchParams(location.search).has(FIRST_SESSION_PARAM);

  useEffect(() => {
    agentLoadConversations({ projectId });
  }, [projectId, agentLoadConversations]);

  useEffect(() => {
    if (!conversationId) return undefined;
    let current = true;
    setReady(false);
    agentOpen(conversationId, projectId)
      .then(found => {
        if (!current) return;
        if (!found) navigate(AGENT_PATH, { replace: true, state: { newConversation: true } });
        setReady(true);
      })
      .catch(() => current && setReady(true));
    return () => {
      current = false;
    };
  }, [conversationId, projectId, agentOpen, navigate]);

  useEffect(() => {
    if (conversationId) return;
    if (fresh) {
      agentNew();
      setReady(true);
      return;
    }
    if (listState !== 'loaded' && listState !== 'error') return;
    const conversations = useStore.getState().agentConversations;
    const open = conversations.find(isActiveAgentSession) || conversations[0];
    if (open) {
      navigate(conversationPath(open.id), { replace: true });
      return;
    }
    agentNew();
    setReady(true);
  }, [conversationId, fresh, listState, agentNew, navigate]);

  const openConversation = useCallback(id => navigate(conversationPath(id)), [navigate]);
  const startNew = useCallback(
    () => navigate(AGENT_PATH, { state: { newConversation: true } }),
    [navigate]
  );
  const onConversationStarted = useCallback(
    session => navigate(conversationPath(session.id), { replace: !conversationId }),
    [navigate, conversationId]
  );

  return { conversationId, ready, openConversation, startNew, onConversationStarted };
};

export default useConversationRoute;
