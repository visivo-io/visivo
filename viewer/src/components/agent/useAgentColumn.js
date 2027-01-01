import { useCallback, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import useStore from '../../stores/store';
import { isActiveAgentSession } from '../../stores/agentStore';
import { getViewerBase, viewerPath } from '../../contexts/viewerBase';
import { projectModes } from '../common/projectModes';
import { hasBlockingModal, isMacPlatform } from '../views/workspace/useWorkspaceTabShortcuts';
import { AGENT_PATH } from './useConversationRoute';
import { viewHome } from './agentPage';

const SHORTCUT = isMacPlatform() ? '⌘J' : 'Ctrl+J';

const isShortcut = event =>
  (isMacPlatform() ? event.metaKey : event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  event.key?.toLowerCase() === 'j';

/**
 * The agent column as the top bar sees it: whether it is open, and the props
 * for the Agent button.
 *
 * The Conversations page shows the same conversation at full width, so there
 * the button goes back to the page you came from with the column open.
 */
export const useAgentColumn = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const open = useStore(state => Boolean(state.agentColumnOpen));
  const returnPath = useStore(state => state.agentReturnPath);
  const setOpen = useStore(state => state.setAgentColumnOpen);
  const onAgentPage = projectModes({ pathname, agentBase: viewerPath(AGENT_PATH) }).agent;

  const toggle = useCallback(() => {
    if (!onAgentPage) {
      setOpen(!open);
      return;
    }
    setOpen(true);
    const ours = returnPath?.startsWith(getViewerBase() || '/');
    navigate(ours ? returnPath : viewHome());
  }, [onAgentPage, open, returnPath, navigate, setOpen]);

  return {
    open: open && !onAgentPage,
    onAgentPage,
    toggle,
    button: {
      onClick: toggle,
      pressed: open && !onAgentPage,
      current: onAgentPage,
      title: `${open && !onAgentPage ? 'Close' : 'Open'} the agent (${SHORTCUT})`,
    },
  };
};

/** What keeps working while the column is closed: the shortcut, the way back, and the poll. */
export const useAgentColumnBackground = ({ available, open, onAgentPage, toggle }) => {
  const { pathname, search } = useLocation();
  const projectId = useStore(state => state.project?.id);
  const running = useStore(state => isActiveAgentSession(state.agentSession));
  const setReturnPath = useStore(state => state.setAgentReturnPath);

  useEffect(() => {
    if (available && !onAgentPage) setReturnPath?.(`${pathname}${search}`);
  }, [available, onAgentPage, pathname, search, setReturnPath]);

  useEffect(() => {
    if (!available) return undefined;
    const onKeyDown = event => {
      if (!isShortcut(event) || (!open && hasBlockingModal())) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [available, open, toggle]);

  // The prompt box polls while it is on screen. Closed, this does, so the page
  // still refreshes when the turn ends.
  const unwatched = available && running && !open && !onAgentPage;
  useEffect(() => {
    if (!unwatched) return undefined;
    const { agentSession, agentWatch, agentStopWatching } = useStore.getState();
    agentWatch(agentSession, projectId);
    return agentStopWatching;
  }, [unwatched, projectId]);
};

export default useAgentColumn;
