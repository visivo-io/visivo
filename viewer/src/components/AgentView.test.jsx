/**
 * The Agent tab: the conversation, and an external MCP client's calls grouped
 * beneath it. The loop's own calls already sit under their turn, so the log
 * must never repeat them.
 */
import React from 'react';
import { render, screen, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AgentView from './AgentView';
import useStore from '../stores/store';
import {
  deleteAgentSession,
  fetchAgentActions,
  fetchAgentSession,
  listAgentSessionsPage,
} from '../api/agent';
import userEvent from '@testing-library/user-event';
import { subscribe, canDeliver } from '../events/eventSource';
import { futureFlags } from '../router-config';
import { writeOnboardingState } from './onboarding/onboardingState';

jest.mock('../api/agent', () => ({
  fetchAgentActions: jest.fn(),
  fetchAgentSession: jest.fn(),
  listAgentSessionsPage: jest.fn(),
  deleteAgentSession: jest.fn(),
  renameAgentSession: jest.fn(),
}));
// Tested on its own; here it only has to be on the page.
jest.mock('./AgentPrompt', () => ({ autoSend, ready, onConversationStarted }) => (
  <div data-testid="agent-prompt" data-auto-send={autoSend || ''} data-ready={String(ready)}>
    <button type="button" onClick={() => onConversationStarted({ id: 'started' })}>
      started
    </button>
  </div>
));
jest.mock('../events/eventSource', () => ({
  subscribe: jest.fn(() => jest.fn()),
  canDeliver: jest.fn(() => true),
}));

const action = (overrides = {}) => ({
  id: 1,
  timestamp: 1_700_000_000,
  tool: 'write_model',
  object: { type: 'model', name: 'orders' },
  outcome: 'ok',
  error: null,
  summary: "write_model model 'orders'",
  source: 'mcp',
  session_id: null,
  ...overrides,
});

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}

const renderView = (entry = '/agent', props = {}) =>
  render(
    <MemoryRouter future={futureFlags} initialEntries={[entry]}>
      <Routes>
        <Route path="/agent/:conversationId?" element={<AgentView {...props} />} />
      </Routes>
      <Where />
    </MemoryRouter>
  );

afterEach(() => {
  useStore.getState().agentStopWatching();
});

beforeEach(() => {
  jest.clearAllMocks();
  useStore.setState({ agentSession: null, agentConversations: [], agentListState: 'idle' });
  listAgentSessionsPage.mockResolvedValue({ sessions: [], nextCursor: null });
  fetchAgentSession.mockResolvedValue(null);
  canDeliver.mockReturnValue(true);
  subscribe.mockReturnValue(jest.fn());
  fetchAgentActions.mockResolvedValue([]);
});

const settled = () =>
  waitFor(() => expect(screen.getByTestId('agent-prompt')).toHaveAttribute('data-ready', 'true'));

const external = () => screen.findByRole('region', { name: 'External MCP calls' });

describe('what is listed', () => {
  test("an external client's calls are grouped like an agent turn", async () => {
    fetchAgentActions.mockResolvedValue([action()]);

    renderView();

    const group = await external();
    expect(within(group).getByTestId('agent-turn-actions')).toHaveTextContent('1 tool call');
    expect(within(group).getByText('write_model')).toBeInTheDocument();
  });

  test('they sit above the conversation, so the prompt box is last', async () => {
    fetchAgentActions.mockResolvedValue([action()]);

    renderView();

    const group = await external();
    const prompt = screen.getByTestId('agent-prompt');
    expect(group.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("the agent's own calls are not listed again", async () => {
    // They already sit under the turn that made them.
    fetchAgentActions.mockResolvedValue([action({ source: 'agent', session_id: 's1' })]);

    renderView();

    await waitFor(() => expect(fetchAgentActions).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'External MCP calls' })).not.toBeInTheDocument();
    expect(screen.queryByText('write_model')).not.toBeInTheDocument();
  });

  test("unattributed calls are the cloud loop's and are not listed either", async () => {
    fetchAgentActions.mockResolvedValue([action({ source: undefined })]);

    renderView();

    await waitFor(() => expect(fetchAgentActions).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'External MCP calls' })).not.toBeInTheDocument();
  });

  test('a group reads oldest first', async () => {
    fetchAgentActions.mockResolvedValue([
      action({ id: 2, tool: 'write_chart', object: null }),
      action({ id: 1, tool: 'write_model', object: null }),
    ]);

    renderView();

    const rows = within(await external()).getAllByTestId('agent-turn-action');
    expect(rows.map(row => row.textContent)).toEqual(['write_model', 'write_chart']);
  });

  test('there is no visible title or subheading, and the prompt is there from the start', async () => {
    fetchAgentActions.mockReturnValue(new Promise(() => {}));

    renderView();

    expect(screen.getByTestId('agent-prompt')).toBeInTheDocument();
    expect(screen.queryByText(/connect your own MCP client/)).not.toBeInTheDocument();
    // The placeholder explains the page; the heading stays for screen readers only.
    expect(screen.getByRole('heading', { level: 1, name: 'Agent' })).toHaveClass('sr-only');
    await settled();
  });
});

describe('an entry is navigable', () => {
  test('an object reference links into the workspace', async () => {
    fetchAgentActions.mockResolvedValue([action()]);

    renderView();

    const link = await screen.findByTestId('agent-action-object-orders');
    expect(link).toHaveAttribute('href', '/workspace?edit=model%3Aorders');
  });

  test('a tool about no object renders without one', async () => {
    fetchAgentActions.mockResolvedValue([action({ tool: 'get_schema', object: null })]);

    renderView();

    expect(within(await external()).getByText('get_schema')).toBeInTheDocument();
  });
});

describe('when something failed', () => {
  test('it is counted, and says why', async () => {
    fetchAgentActions.mockResolvedValue([
      action({ outcome: 'error', error: "No source named 'nope'." }),
    ]);

    renderView();

    const group = await external();
    expect(within(group).getByTestId('agent-turn-actions-failed')).toHaveTextContent('1 failed');
    expect(within(group).getByText(/No source named/)).toBeInTheDocument();
  });
});

describe('where its data comes from', () => {
  test('it subscribes rather than polling on its own', async () => {
    renderView();

    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    expect(subscribe.mock.calls[0][0].event).toBe('agent_action');
  });

  test('what the topic delivers replaces the list', async () => {
    renderView();
    await waitFor(() => expect(subscribe).toHaveBeenCalled());

    const handler = subscribe.mock.calls[0][1];
    // The seam calls the handler from outside React, which is exactly what a
    // socket push will do.
    await act(async () => {
      handler([action({ id: 2, tool: 'write_chart', object: null })]);
    });

    expect(within(await external()).getByText('write_chart')).toBeInTheDocument();
  });

  test('it stops subscribing when the tab goes away', async () => {
    const unsubscribe = jest.fn();
    subscribe.mockReturnValue(unsubscribe);

    const { unmount } = renderView();
    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    unmount();

    expect(unsubscribe).toHaveBeenCalled();
  });

  test('an unreachable server says so, without hiding the prompt', async () => {
    fetchAgentActions.mockRejectedValue(new Error('nope'));

    renderView();

    expect(await screen.findByTestId('agent-view-error')).toBeInTheDocument();
    expect(screen.getByTestId('agent-prompt')).toBeInTheDocument();
  });

  test('a dist build lists nothing and does not subscribe', async () => {
    canDeliver.mockReturnValue(false);

    renderView();

    expect(screen.queryByRole('region', { name: 'External MCP calls' })).not.toBeInTheDocument();
    expect(subscribe).not.toHaveBeenCalled();
    await settled();
  });
});

describe('use your own agent panel', () => {
  test('is on the page even with no external calls', async () => {
    renderView();
    await waitFor(() => expect(fetchAgentActions).toHaveBeenCalled());
    expect(screen.getByRole('region', { name: 'Use your own agent' })).toBeInTheDocument();
  });

  test('is left out of a build with no server', async () => {
    canDeliver.mockReturnValue(false);
    renderView();
    await screen.findByTestId('agent-prompt');
    expect(screen.queryByRole('region', { name: 'Use your own agent' })).not.toBeInTheDocument();
  });
});

describe('the first session from onboarding (VIS-1759)', () => {
  beforeEach(() => window.localStorage.clear());

  test('says what will happen, and starts the session with the source', async () => {
    writeOnboardingState({ first_session: { source: 'sales', requested_at: 'then' } });

    renderView('/agent?first_session=sales');

    const intro = await screen.findByRole('region', { name: 'Your first session' });
    expect(intro).toHaveTextContent('sales');
    expect(intro).toHaveTextContent('Nothing is committed');
    expect(screen.getByTestId('agent-prompt').dataset.autoSend).toMatch(/"sales"/);
  });

  test('once started, a reload does not send it again', async () => {
    writeOnboardingState({
      first_session: { source: 'sales', requested_at: 'then', started_at: 'later' },
    });

    renderView('/agent?first_session=sales');

    await screen.findByRole('region', { name: 'Your first session' });
    expect(screen.getByTestId('agent-prompt').dataset.autoSend).toBe('');
  });

  test('the ordinary Agent tab has neither', async () => {
    renderView();

    await waitFor(() => expect(fetchAgentActions).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Your first session' })).not.toBeInTheDocument();
    expect(screen.getByTestId('agent-prompt').dataset.autoSend).toBe('');
  });
});

describe('which conversation is open', () => {
  const ready = async () =>
    waitFor(() => expect(screen.getByTestId('agent-prompt')).toHaveAttribute('data-ready', 'true'));

  test('a conversation URL opens that conversation', async () => {
    fetchAgentSession.mockResolvedValue({ id: 's1', state: 'succeeded', transcript: [] });

    renderView('/agent/s1');

    await ready();
    expect(fetchAgentSession).toHaveBeenCalledWith('s1', undefined);
    expect(useStore.getState().agentSession.id).toBe('s1');
  });

  test('a conversation that is gone falls back to a new one', async () => {
    fetchAgentSession.mockResolvedValue(null);

    renderView('/agent/gone');

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/agent$/));
    await ready();
    expect(useStore.getState().agentSession).toBeNull();
  });

  test('the bare URL opens the conversation still running', async () => {
    listAgentSessionsPage.mockResolvedValue({
      sessions: [
        { id: 'newer', state: 'succeeded' },
        { id: 'busy', state: 'running' },
      ],
      nextCursor: null,
    });
    fetchAgentSession.mockResolvedValue({ id: 'busy', state: 'succeeded', transcript: [] });

    renderView('/agent');

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/agent/busy'));
  });

  test('the bare URL opens the newest conversation', async () => {
    listAgentSessionsPage.mockResolvedValue({
      sessions: [
        { id: 'newer', state: 'succeeded' },
        { id: 'older', state: 'succeeded' },
      ],
      nextCursor: null,
    });
    fetchAgentSession.mockResolvedValue({ id: 'newer', state: 'succeeded', transcript: [] });

    renderView('/agent');

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/agent/newer'));
    await ready();
    expect(useStore.getState().agentSession.id).toBe('newer');
  });

  test('with no conversations the bare URL opens an empty one', async () => {
    renderView('/agent');

    await ready();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/agent$/);
    expect(useStore.getState().agentSession).toBeNull();
  });

  test('the onboarding first session opens an empty one', async () => {
    window.localStorage.clear();
    listAgentSessionsPage.mockResolvedValue({
      sessions: [{ id: 'newer', state: 'succeeded' }],
      nextCursor: null,
    });

    renderView('/agent?first_session=sales');

    await ready();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/agent$/);
    expect(fetchAgentSession).not.toHaveBeenCalled();
  });

  test('a list that cannot be read still leaves the page usable', async () => {
    listAgentSessionsPage.mockRejectedValue(new Error('offline'));

    renderView('/agent');

    await ready();
  });

  test('a conversation started here gets its own URL', async () => {
    renderView('/agent');
    await ready();

    act(() => screen.getByText('started').click());

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/agent/started'));
  });
});

describe('the Conversations page', () => {
  const listed = [
    { id: 's1', title: 'Revenue chart', state: 'succeeded', updated_at: new Date().toISOString() },
    { id: 's2', title: 'Costs model', state: 'succeeded', updated_at: new Date().toISOString() },
  ];

  beforeEach(() => {
    listAgentSessionsPage.mockResolvedValue({ sessions: listed, nextCursor: null });
  });

  test('lists the conversations beside the open one', async () => {
    fetchAgentSession.mockResolvedValue({ ...listed[0], transcript: [] });

    renderView('/agent/s1');

    const nav = await screen.findByRole('navigation', { name: 'Conversations' });
    expect(await within(nav).findByText('Costs model')).toBeInTheDocument();
    expect(await screen.findByTestId('conversation-title')).toHaveTextContent('Revenue chart');
    expect(screen.getByTestId('conversations-page')).toHaveAttribute('data-layout', 'wide');
  });

  test('clicking a row opens that conversation', async () => {
    fetchAgentSession.mockImplementation(async id => ({
      ...listed.find(row => row.id === id),
      transcript: [],
    }));
    renderView('/agent');
    await settled();
    const nav = await screen.findByRole('navigation', { name: 'Conversations' });

    await userEvent.click(await within(nav).findByText('Costs model'));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/agent/s2'));
  });

  test('New leaves the open conversation for an empty one', async () => {
    fetchAgentSession.mockResolvedValue({ ...listed[0], transcript: [] });
    renderView('/agent/s1');
    await waitFor(() => expect(useStore.getState().agentSession?.id).toBe('s1'));

    await userEvent.click(screen.getByTestId('conversation-new'));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/agent$/));
    expect(useStore.getState().agentSession).toBeNull();
    expect(screen.getByTestId('conversation-title')).toHaveTextContent('New conversation');
  });

  test('deleting the open conversation leaves an empty one', async () => {
    fetchAgentSession.mockResolvedValue({ ...listed[0], transcript: [] });
    deleteAgentSession.mockResolvedValue();
    renderView('/agent/s1');
    await waitFor(() => expect(useStore.getState().agentSession?.id).toBe('s1'));

    await userEvent.click(screen.getByRole('button', { name: 'Delete Revenue chart' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/agent$/));
    expect(screen.queryByText('Revenue chart')).not.toBeInTheDocument();
  });

  test('a failed delete says so and keeps the row', async () => {
    deleteAgentSession.mockRejectedValue(new Error('Failed to delete the conversation'));
    renderView('/agent');
    await settled();

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Costs model' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByTestId('conversations-action-error')).toHaveTextContent(
      'Failed to delete'
    );
    expect(screen.getByText('Costs model')).toBeInTheDocument();
  });

  describe('when narrow', () => {
    test('the conversation fills the page and the back arrow shows the list', async () => {
      renderView('/agent', { layout: 'narrow' });
      await settled();

      expect(screen.queryByRole('navigation', { name: 'Conversations' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('conversations-back'));

      expect(screen.getByRole('navigation', { name: 'Conversations' })).toBeInTheDocument();
      expect(screen.queryByTestId('agent-prompt')).not.toBeInTheDocument();
    });

    test('opening a conversation from the list goes back to it', async () => {
      fetchAgentSession.mockResolvedValue({ ...listed[1], transcript: [] });
      renderView('/agent', { layout: 'narrow' });
      await settled();

      await userEvent.click(screen.getByTestId('conversations-back'));
      await userEvent.click(await screen.findByText('Costs model'));

      expect(await screen.findByTestId('agent-prompt')).toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: 'Conversations' })).not.toBeInTheDocument();
    });
  });
});
