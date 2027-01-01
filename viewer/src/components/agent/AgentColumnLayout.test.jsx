import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useMediaQuery } from '@mui/material';
import AgentColumnLayout from './AgentColumnLayout';
import { useAgentColumn } from './useAgentColumn';
import useStore from '../../stores/store';
import { fetchAgentSession, listAgentSessionsPage } from '../../api/agent';
import { futureFlags } from '../../router-config';

jest.mock('@mui/material', () => ({
  ...jest.requireActual('@mui/material'),
  useMediaQuery: jest.fn(() => false),
}));
jest.mock('../../api/agent', () => ({
  fetchAgentSession: jest.fn(),
  listAgentSessionsPage: jest.fn(),
  deleteAgentSession: jest.fn(),
  renameAgentSession: jest.fn(),
}));
// Tested on its own; here it only has to be in the column.
jest.mock('../AgentPrompt', () => ({ ready, startedOn }) => (
  <div data-testid="agent-prompt" data-ready={String(ready)} data-page={startedOn.path}>
    <textarea id="agent-prompt-input" aria-label="prompt" />
  </div>
));

const conversation = (id, state = 'succeeded') => ({
  id,
  state,
  title: `Conversation ${id}`,
  transcript: [],
});

const Shell = ({ available }) => {
  const { button } = useAgentColumn();
  const location = useLocation();
  return (
    <>
      <button data-testid="top-nav-agent" aria-pressed={button.pressed} onClick={button.onClick}>
        Agent
      </button>
      <Link to="/workspace">to edit</Link>
      <div data-testid="where">{`${location.pathname}${location.search}`}</div>
      <AgentColumnLayout available={available}>
        <Routes>
          <Route path="*" element={<div data-testid="page" />} />
        </Routes>
      </AgentColumnLayout>
    </>
  );
};

const renderShell = (entry = '/project', props = {}) =>
  render(
    <MemoryRouter future={futureFlags} initialEntries={[entry]}>
      <Shell {...props} />
    </MemoryRouter>
  );

const toggle = () => fireEvent.click(screen.getByTestId('top-nav-agent'));
const pressShortcut = () => fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
const title = text => waitFor(() => expect(screen.getByTestId('agent-column-title')).toHaveTextContent(text));

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  useMediaQuery.mockReturnValue(false);
  listAgentSessionsPage.mockResolvedValue({
    sessions: [conversation('new'), conversation('old')],
    nextCursor: null,
  });
  fetchAgentSession.mockImplementation(async id => conversation(id));
  useStore.setState({
    project: { id: 'p1' },
    agentSession: null,
    agentConversations: [],
    agentProjectId: undefined,
    agentFresh: false,
    agentColumnOpen: false,
    agentColumnFocus: false,
    agentReturnPath: null,
    checkCommitStatus: jest.fn(),
  });
});

afterEach(() => useStore.getState().agentStopWatching());

test('the button and the shortcut open and close it', async () => {
  renderShell();
  expect(screen.queryByTestId('agent-column')).not.toBeInTheDocument();

  toggle();
  expect(await screen.findByTestId('agent-column')).toBeInTheDocument();
  expect(screen.getByTestId('top-nav-agent')).toHaveAttribute('aria-pressed', 'true');
  await title('Conversation new');
  expect(screen.getByLabelText('prompt')).toHaveFocus();

  pressShortcut();
  expect(screen.queryByTestId('agent-column')).not.toBeInTheDocument();
  pressShortcut();
  expect(await screen.findByTestId('agent-column')).toBeInTheDocument();
});

test('the shortcut does not open it under a dialog', () => {
  renderShell();
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  document.body.appendChild(dialog);
  pressShortcut();
  dialog.remove();
  expect(useStore.getState().agentColumnOpen).toBe(false);
});

test('the same conversation stays as the page beside it changes', async () => {
  useStore.setState({ agentColumnOpen: true });
  renderShell();
  await title('Conversation new');
  const column = screen.getByTestId('agent-column');

  fireEvent.click(screen.getByText('to edit'));
  expect(screen.getByTestId('agent-prompt')).toHaveAttribute('data-page', '/workspace');
  expect(screen.getByTestId('agent-column')).toBe(column);
  expect(fetchAgentSession).toHaveBeenCalledTimes(1);
});

test('opens the running conversation before the newest', async () => {
  listAgentSessionsPage.mockResolvedValue({
    sessions: [conversation('new'), conversation('busy', 'running')],
    nextCursor: null,
  });
  useStore.setState({ agentColumnOpen: true });
  renderShell();
  await title('Conversation busy');
});

test('New empties it in place, and reopening keeps it empty', async () => {
  useStore.setState({ agentColumnOpen: true });
  renderShell();
  await title('Conversation new');

  fireEvent.click(screen.getByLabelText('New conversation'));
  await title('New conversation');
  expect(screen.getByTestId('where')).toHaveTextContent('/project');

  toggle();
  toggle();
  await waitFor(() =>
    expect(screen.getByTestId('agent-prompt')).toHaveAttribute('data-ready', 'true')
  );
  await title('New conversation');
});

test('another project does not keep the last one\'s conversation', async () => {
  useStore.setState({
    agentColumnOpen: true,
    agentSession: conversation('theirs'),
    agentProjectId: 'p0',
  });
  renderShell();
  await title('Conversation new');
  expect(listAgentSessionsPage).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1' }));
});

test('on the Conversations page there is no column, and the button goes back with it open', async () => {
  useStore.setState({ agentColumnOpen: true, agentReturnPath: '/workspace?edit=chart:a' });
  renderShell('/agent/new');
  expect(screen.queryByTestId('agent-column')).not.toBeInTheDocument();
  expect(screen.getByTestId('top-nav-agent')).toHaveAttribute('aria-pressed', 'false');

  toggle();
  expect(screen.getByTestId('where')).toHaveTextContent('/workspace?edit=chart:a');
  expect(await screen.findByTestId('agent-column')).toBeInTheDocument();
});

test('where the agent cannot write there is no column and no shortcut', () => {
  useStore.setState({ agentColumnOpen: true });
  renderShell('/project', { available: false });
  expect(screen.queryByTestId('agent-column')).not.toBeInTheDocument();
  pressShortcut();
  expect(useStore.getState().agentColumnOpen).toBe(true);
});

test('on a narrow window it is a sheet that Escape closes, giving focus back', async () => {
  useMediaQuery.mockReturnValue(true);
  renderShell();
  toggle();
  expect(await screen.findByTestId('agent-column')).toHaveAttribute('data-layout', 'sheet');

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByTestId('agent-column')).not.toBeInTheDocument();
  expect(screen.getByTestId('top-nav-agent')).toHaveFocus();
});

test('beside the page, Escape leaves it open', async () => {
  useStore.setState({ agentColumnOpen: true });
  renderShell();
  await title('Conversation new');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByTestId('agent-column')).toBeInTheDocument();
});

test('a running turn is still followed while the column is closed', async () => {
  useStore.setState({ agentSession: conversation('a', 'running'), agentProjectId: 'p1' });
  renderShell();
  await waitFor(() => expect(useStore.getState().agentSession.state).toBe('succeeded'), {
    timeout: 3000,
  });
});
