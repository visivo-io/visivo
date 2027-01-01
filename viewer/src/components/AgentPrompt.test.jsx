import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AgentPrompt, { Transcript } from './AgentPrompt';
import useStore from '../stores/store';
import { futureFlags } from '../router-config';
import {
  cancelAgentSession,
  fetchAgentSession,
  listAgentSessions,
  startAgentSession,
  uploadAgentAttachment,
} from '../api/agent';
import {
  authorizationProgress,
  fetchAuthorization,
  startAuthorization,
} from '../api/authorization';

jest.mock('../api/agent', () => ({
  startAgentSession: jest.fn(),
  fetchAgentSession: jest.fn(),
  cancelAgentSession: jest.fn(),
  listAgentSessions: jest.fn(),
  listAgentSessionsPage: jest.fn(),
  renameAgentSession: jest.fn(),
  deleteAgentSession: jest.fn(),
  uploadAgentAttachment: jest.fn(),
}));

jest.mock('../api/authorization', () => ({
  fetchAuthorization: jest.fn(),
  startAuthorization: jest.fn(),
  authorizationProgress: jest.fn(),
}));

const session = (state, extra = {}) => ({ id: 's1', state, transcript: [], ...extra });

const said = (role, text) => ({ role, text, at: `2026-09-27T12:0${text.length}:00` });

const openConversation = conversation => useStore.setState({ agentSession: conversation });

afterEach(() => {
  useStore.getState().agentStopWatching();
});

beforeEach(() => {
  jest.clearAllMocks();
  useStore.setState({
    agentSession: null,
    agentConversations: [],
    agentPollError: null,
    _refreshNamedChildren: jest.fn(),
  });
  // The default for every test that is not about resuming: this project has
  // no earlier conversation.
  listAgentSessions.mockResolvedValue([]);
  // And for every test that is not about authorizing: already connected, so
  // the prompt box is what renders.
  fetchAuthorization.mockResolvedValue({ authorized: true, host: 'https://app.visivo.io' });
});

describe('AgentPrompt', () => {
  it('will not send an empty prompt', async () => {
    render(<AgentPrompt />);
    // Awaited because the authorization check settles after mount; asserting
    // synchronously leaves its state update outside act().
    expect(await screen.findByTestId('agent-send')).toBeDisabled();
  });

  it('says in the box what it can be asked for, and that changes are drafts', async () => {
    render(<AgentPrompt />);

    const input = await screen.findByLabelText('What should the agent do?');
    expect(input.placeholder).toMatch(/model, insight, chart, table or dashboard/);
    expect(input.placeholder).toMatch(/drafts you review/);
  });

  it('sends the prompt and then shows the answer in the transcript', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', {
        output: 'Built the model.',
        transcript: [said('user', 'build a model'), said('agent', 'Built the model.')],
      })
    );
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'build a model');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenCalledWith({
      projectId: undefined,
      prompt: 'build a model',
      sessionId: undefined,
    });
    expect(await screen.findByTestId('agent-transcript')).toHaveTextContent('Built the model.');
  });

  it('offers Stop instead of Send while it is working', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('running'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-stop')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-send')).not.toBeInTheDocument();
  });

  it('stopping says the drafts survived', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('running'));
    cancelAgentSession.mockResolvedValue({ cancelled: true, session: session('cancelled') });
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));
    await userEvent.click(await screen.findByTestId('agent-stop'));

    expect(await screen.findByTestId('agent-cancelled')).toHaveTextContent(
      /still there as a draft/
    );
  });

  it('shows the setup instructions verbatim when no key is configured', async () => {
    // The first-run case. The backend's message IS the instructions, so it is
    // shown rather than replaced with a generic failure.
    startAgentSession.mockResolvedValue({ unconfigured: 'Set ANTHROPIC_API_KEY, or add ...' });
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-notice-configure')).toHaveTextContent(
      'Set ANTHROPIC_API_KEY'
    );
  });

  it('says so when another agent is already working', async () => {
    startAgentSession.mockResolvedValue({
      busy: { session: session('running'), message: 'The agent is already working.' },
    });
    fetchAgentSession.mockResolvedValue(session('running'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-notice-busy')).toHaveTextContent(
      'The agent is already working.'
    );
  });

  it('offers to open the running conversation instead of switching to it', async () => {
    startAgentSession.mockResolvedValue({
      busy: {
        session: session('running', { id: 'other', title: 'Revenue work' }),
        message: 'Busy.',
      },
    });
    const onOpenConversation = jest.fn();
    render(<AgentPrompt onOpenConversation={onOpenConversation} />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));
    await userEvent.click(await screen.findByTestId('agent-notice-busy-action'));

    expect(onOpenConversation).toHaveBeenCalledWith('other');
    expect(useStore.getState().agentSession).toBeNull();
    expect(screen.getByLabelText('What should the agent do?')).toHaveValue('go');
  });

  it('says so without opening it when the running turn is not ours to see', async () => {
    startAgentSession.mockResolvedValue({ busy: { session: null, message: 'Busy.' } });
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-notice-busy')).toHaveTextContent('Busy.');
    expect(fetchAgentSession).not.toHaveBeenCalled();
  });

  it('surfaces a failure with its reason behind Show details', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('failed', { error: 'the provider said no' }));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    const failed = await screen.findByTestId('agent-failed');
    expect(failed).toHaveTextContent('The agent stopped because of an error.');
    expect(failed).not.toHaveTextContent('the provider said no');
    await userEvent.click(screen.getByTestId('agent-failed-toggle'));
    expect(screen.getByTestId('agent-failed-details')).toHaveTextContent('the provider said no');
  });

  it('replaces a raw provider status with plain copy', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('failed', { error: 'TurnFailed 503' }));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    const failed = await screen.findByTestId('agent-failed');
    expect(failed).toHaveTextContent('The AI model is busy right now.');
    expect(failed).not.toHaveTextContent('TurnFailed');
    expect(failed).toHaveAttribute('data-failure-code', 'provider_busy');
  });

  it('says the agent could not start, with the reason behind Show details', async () => {
    startAgentSession.mockRejectedValue(new Error('Failed to start the agent'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    const notice = await screen.findByTestId('agent-notice-error');
    expect(notice).toHaveAttribute('data-failure-code', 'start_failed');
    expect(notice).toHaveTextContent('The agent could not start.');
    await userEvent.click(screen.getByTestId('agent-notice-error-toggle'));
    expect(screen.getByTestId('agent-notice-error-details')).toHaveTextContent(
      'Failed to start the agent'
    );
  });

  it('says the agent could not be stopped', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('running'));
    cancelAgentSession.mockRejectedValue(new Error('Failed to stop the agent'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));
    await userEvent.click(await screen.findByTestId('agent-stop'));

    const notice = await screen.findByTestId('agent-notice-error');
    expect(notice).toHaveAttribute('data-failure-code', 'stop_failed');
    expect(notice).toHaveTextContent('The agent could not be stopped.');
  });

  it('shows a waiting line while the turn is queued', async () => {
    startAgentSession.mockResolvedValue({ session: session('queued') });
    fetchAgentSession.mockResolvedValue(session('queued'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-working')).toHaveTextContent(
      'Waiting for the agent to start…'
    );
  });

  it('keeps the prompt when it could not be sent, so it is not retyped', async () => {
    startAgentSession.mockResolvedValue({ unconfigured: 'no key' });
    render(<AgentPrompt />);
    const input = screen.getByLabelText('What should the agent do?');

    await userEvent.type(input, 'expensive to retype');
    await userEvent.click(screen.getByTestId('agent-send'));

    await screen.findByTestId('agent-notice-configure');
    expect(input).toHaveValue('expensive to retype');
  });
});

describe('AgentPrompt — whose model', () => {
  it('says when the answer is coming from the Visivo account', async () => {
    startAgentSession.mockResolvedValue({
      session: session('running', { model_source: 'visivo_cloud' }),
    });
    fetchAgentSession.mockResolvedValue(session('succeeded', { output: 'ok' }));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-model-source')).toHaveTextContent(
      /Using your Visivo account/
    );
  });

  it('says when it is the user’s own key', async () => {
    // Someone spending their own money should never be unsure that they are.
    startAgentSession.mockResolvedValue({
      session: session('running', { model_source: 'byo_key' }),
    });
    fetchAgentSession.mockResolvedValue(session('succeeded', { output: 'ok' }));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-model-source')).toHaveTextContent(
      /Using your own API key/
    );
  });

  it('a period cap reads as a limit, not a failure', async () => {
    startAgentSession.mockResolvedValue({
      limitReached: 'This account has used the $100 limit for this period.',
      limitReason: 'account_limit',
    });
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-notice-limit')).toHaveTextContent(
      /limit for this period/
    );
  });

  it('an empty balance is its own outcome, because the fix is different', async () => {
    // A period cap is waited out; a balance has to be topped up. Telling
    // someone to wait for a balance to reset is a promise nothing keeps
    // (VIS-1384).
    startAgentSession.mockResolvedValue({
      limitReached: 'This account is out of credit. Buy more to keep going.',
      limitReason: 'no_credit',
    });
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    const notice = await screen.findByTestId('agent-notice-no-credit');
    expect(notice).toHaveTextContent(/out of credit/);
    expect(notice).toHaveTextContent(/Buy more/);
  });
});

describe('AgentPrompt — it is a conversation', () => {
  it('a second prompt continues the first, rather than starting over', async () => {
    // Without the session id, "now add a chart to that" has no referent.
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', {
        output: 'Done.',
        transcript: [said('user', 'make a model'), said('agent', 'Done.')],
      })
    );
    render(<AgentPrompt />);
    const box = screen.getByLabelText('What should the agent do?');

    await userEvent.type(box, 'make a model');
    await userEvent.click(screen.getByTestId('agent-send'));
    await screen.findByTestId('agent-transcript');

    await userEvent.type(box, 'now chart it');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenLastCalledWith({
      projectId: undefined,
      prompt: 'now chart it',
      sessionId: 's1',
    });
  });

  it('shows both sides, oldest first', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', {
        transcript: [
          said('user', 'one'),
          said('agent', 'two'),
          said('user', 'three'),
          said('agent', 'four'),
        ],
      })
    );
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'one');
    await userEvent.click(screen.getByTestId('agent-send'));

    const transcript = await screen.findByTestId('agent-transcript');
    const order = within(transcript)
      .getAllByTestId(/^agent-turn-(user|agent)$/)
      .map(turn =>
        turn.textContent
          .replace(within(turn).queryByTestId('agent-turn-time')?.textContent || '', '')
          .replace(/^(You|Agent)/, '')
      );
    expect(order).toEqual(['one', 'two', 'three', 'four']);
  });

  it('puts the prompt box below the conversation', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', { transcript: [said('user', 'one'), said('agent', 'two')] })
    );
    render(<AgentPrompt />);
    const box = screen.getByLabelText('What should the agent do?');

    await userEvent.type(box, 'one');
    await userEvent.click(screen.getByTestId('agent-send'));

    const transcript = await screen.findByTestId('agent-transcript');
    expect(transcript.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('an evicted conversation drops its id so the next Send starts a new one', async () => {
    // Otherwise every subsequent prompt fails the same way against a dead id.
    startAgentSession
      .mockResolvedValueOnce({ session: session('running') })
      .mockResolvedValueOnce({ sessionGone: 'That conversation is no longer available.' })
      .mockResolvedValueOnce({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', { transcript: [said('user', 'a'), said('agent', 'b')] })
    );
    render(<AgentPrompt />);
    const box = screen.getByLabelText('What should the agent do?');

    await userEvent.type(box, 'a');
    await userEvent.click(screen.getByTestId('agent-send'));
    await screen.findByTestId('agent-transcript');

    await userEvent.type(box, 'b');
    await userEvent.click(screen.getByTestId('agent-send'));
    await screen.findByTestId('agent-notice-gone');

    // The prompt is still in the box — it was never sent, so it is not
    // retyped. Pressing Send again is the whole recovery.
    expect(box).toHaveValue('b');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenLastCalledWith({
      projectId: undefined,
      prompt: 'b',
      sessionId: undefined,
    });
  });
});

describe('AgentPrompt — when polling itself is broken', () => {
  it('gives up and says so rather than spinning forever', async () => {
    // A malformed URL threw on every poll and the catch swallowed it, so a
    // structural bug looked like an agent that simply never answered.
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockRejectedValue(new Error('url.replace is not a function'));
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    const notice = await screen.findByTestId('agent-notice-error', {}, { timeout: 10000 });
    expect(notice).toHaveTextContent(/Lost contact with the agent/);
    expect(notice).toHaveAttribute('data-failure-code', 'lost_contact');
    expect(notice).not.toHaveTextContent('url.replace');
  }, 15000);
});

describe('what a turn did', () => {
  // An answer with no visible work reads as an agent that did nothing — the
  // tool calls existed, but in a flat log nothing tied them to the turn.
  const withRouter = () =>
    render(
      <MemoryRouter future={futureFlags}>
        <AgentPrompt />
      </MemoryRouter>
    );

  const call = (overrides = {}) => ({
    id: 1,
    tool: 'write_model',
    object: { type: 'model', name: 'orders' },
    outcome: 'ok',
    error: null,
    ...overrides,
  });

  const answered = actions =>
    session('succeeded', {
      transcript: [said('user', 'build a model'), { ...said('agent', 'Built it.'), actions }],
    });

  const ask = async () => {
    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'build a model');
    await userEvent.click(screen.getByTestId('agent-send'));
  };

  it('counts the tool calls above the answer', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      answered([call(), call({ id: 2, tool: 'write_chart' }), call({ id: 3, tool: 'write_table' })])
    );
    withRouter();
    await ask();

    expect(await screen.findByTestId('agent-turn-actions')).toHaveTextContent('3 tool calls');
  });

  it('says "1 tool call", not "1 tool calls"', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(answered([call()]));
    withRouter();
    await ask();

    expect(await screen.findByTestId('agent-turn-actions')).toHaveTextContent('1 tool call');
  });

  it('lists each call, linked to what it touched', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      answered([
        call(),
        call({ id: 2, tool: 'write_chart', object: { type: 'chart', name: 'revenue' } }),
      ])
    );
    withRouter();
    await ask();

    expect(await screen.findAllByTestId('agent-turn-action')).toHaveLength(2);
    expect(screen.getByTestId('agent-action-object-orders')).toHaveAttribute(
      'href',
      '/workspace?edit=model%3Aorders'
    );
  });

  it('surfaces a failure in the summary, so it need not be expanded to be seen', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      answered([call(), call({ id: 2, outcome: 'error', error: 'no such source' })])
    );
    withRouter();
    await ask();

    expect(await screen.findByTestId('agent-turn-actions-failed')).toHaveTextContent('1 failed');
    expect(screen.getByTestId('agent-turn-actions')).toHaveTextContent('no such source');
  });

  it('shows nothing at all when a turn called no tools', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(answered([]));
    withRouter();
    await ask();

    expect(await screen.findByTestId('agent-transcript')).toHaveTextContent('Built it.');
    expect(screen.queryByTestId('agent-turn-actions')).not.toBeInTheDocument();
  });

  it('survives a turn from a server that does not send actions', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', { transcript: [said('agent', 'Built it.')] })
    );
    withRouter();
    await ask();

    expect(await screen.findByTestId('agent-transcript')).toHaveTextContent('Built it.');
    expect(screen.queryByTestId('agent-turn-actions')).not.toBeInTheDocument();
  });
});

describe('the open conversation', () => {
  // Which conversation is open is the page's to decide, from the URL; this
  // shows whichever the store holds.
  const whole = (id, state, text) =>
    session(state, { id, transcript: [said('user', 'earlier'), said('agent', text)] });

  it('opens at the end of the conversation', async () => {
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    openConversation(whole('s1', 'succeeded', 'Built it earlier.'));

    render(<AgentPrompt />);

    await screen.findByTestId('agent-transcript');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'end' });
    delete Element.prototype.scrollIntoView;
  });

  it('keeps a turn that is still working up to date', async () => {
    openConversation(whole('s1', 'running', 'partway'));
    fetchAgentSession.mockResolvedValue(whole('s1', 'succeeded', 'Finished.'));

    render(<AgentPrompt />);

    expect(await screen.findByText('Finished.')).toBeInTheDocument();
    expect(fetchAgentSession).toHaveBeenCalledWith('s1', undefined);
  });

  it('does not poll a conversation that has already finished', async () => {
    openConversation(whole('s9', 'succeeded', 'Built it earlier.'));
    render(<AgentPrompt />);

    await screen.findByTestId('agent-transcript');
    await new Promise(resolve => setTimeout(resolve, 1200));

    expect(fetchAgentSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-send')).toBeInTheDocument();
  });

  it('with none open, the next message starts a new conversation where it was asked', async () => {
    startAgentSession.mockResolvedValue({ session: session('running', { id: 'new' }) });
    fetchAgentSession.mockResolvedValue(session('succeeded', { id: 'new' }));
    const onConversationStarted = jest.fn();
    render(
      <AgentPrompt
        startedOn={{ label: 'Explorer' }}
        onConversationStarted={onConversationStarted}
      />
    );

    await userEvent.type(await screen.findByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: undefined, startedOn: { label: 'Explorer' } })
    );
    expect(onConversationStarted).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }));
  });

  it('a reply in an open conversation does not start a new one', async () => {
    openConversation(whole('s1', 'succeeded', 'Done.'));
    startAgentSession.mockResolvedValue({ session: whole('s1', 'running', 'Done.') });
    fetchAgentSession.mockResolvedValue(whole('s1', 'succeeded', 'Done again.'));
    const onConversationStarted = jest.fn();
    render(<AgentPrompt onConversationStarted={onConversationStarted} />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'more');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1' }));
    expect(onConversationStarted).not.toHaveBeenCalled();
  });
});

describe('before this serve has been authorized', () => {
  // It used to meet a first-time user with the resolver's BYO error — "Set
  // ANTHROPIC_API_KEY, or add `agent: api_key:` to ~/.visivo/profile.yml" —
  // which asks them to go and acquire a provider account, in a terminal, for
  // something this page can do in one click.
  const unauthorized = () =>
    fetchAuthorization.mockResolvedValue({
      authorized: false,
      host: 'https://app.visivo.io',
    });

  it('offers to connect the account instead of a prompt box', async () => {
    unauthorized();
    render(<AgentPrompt />);

    expect(await screen.findByTestId('agent-authorize-button')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-send')).not.toBeInTheDocument();
  });

  it('names the deployment it would connect to', async () => {
    // One host per serve — the page should not leave someone guessing which.
    unauthorized();
    render(<AgentPrompt />);

    expect(await screen.findByTestId('agent-authorize-host')).toHaveTextContent(
      'https://app.visivo.io'
    );
  });

  it('runs the device flow and becomes usable without a reload', async () => {
    unauthorized();
    startAuthorization.mockResolvedValue({ authId: 'a1', url: 'https://app.visivo.io/x' });
    authorizationProgress.mockResolvedValue({ done: true, failed: false, message: 'Authorized' });
    window.open = jest.fn();
    render(<AgentPrompt />);

    await userEvent.click(await screen.findByTestId('agent-authorize-button'));
    // What the popup lands on, once.
    expect(startAuthorization).toHaveBeenCalled();

    fetchAuthorization.mockResolvedValue({ authorized: true, host: 'https://app.visivo.io' });

    expect(
      await screen.findByTestId('agent-send', undefined, { timeout: 5000 })
    ).toBeInTheDocument();
  });

  it('keeps bring-your-own-key, below and collapsed', async () => {
    // Real, and the option that keeps working when the credit runs out — just
    // not the first ask. Stated outright rather than waiting on a failed
    // request to reveal it: the prompt box is not on screen here, so nothing
    // can fail to produce the instructions.
    unauthorized();
    render(<AgentPrompt />);

    const byo = await screen.findByTestId('agent-authorize-byo');
    expect(byo).toHaveTextContent('ANTHROPIC_API_KEY');
    // A disclosure, not the headline.
    expect(byo.tagName).toBe('DETAILS');
    expect(byo).not.toHaveAttribute('open');
  });

  it('does not hide a conversation already on screen behind a login', async () => {
    // Someone using their own key is authorized for nothing and still has a
    // transcript. Replacing it with a sign-in prompt would lose their work.
    fetchAuthorization.mockResolvedValue({ authorized: true, host: 'https://app.visivo.io' });
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('succeeded', { transcript: [said('agent', 'Built it.')] })
    );
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));
    await screen.findByTestId('agent-transcript');

    fetchAuthorization.mockResolvedValue({ authorized: false, host: 'https://app.visivo.io' });

    expect(screen.getByTestId('agent-transcript')).toBeInTheDocument();
  });
});

describe('running out of credit mid-turn', () => {
  // The limit applies to a local serve too — core gates every call to the
  // inference proxy, whoever is calling. What was missing was saying so: it
  // arrived as "status_code: 429, model_name: google/gemini-2.5-pro, body:
  // {...}", which reads as Google rate-limiting us.
  const refused = () =>
    session('failed', {
      error: 'This account has used its $30 of free credit.',
      action: 'inference_limit_reached',
      transcript: [said('user', 'build a model')],
    });

  it('reads as a limit, not as a crash', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(refused());
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'build a model');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-limit-reached')).toHaveTextContent(
      '$30 of free credit'
    );
    expect(screen.queryByTestId('agent-failed')).not.toBeInTheDocument();
  });

  it('still shows an ordinary failure as a failure', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(
      session('failed', { error: 'something actually broke', action: null })
    );
    render(<AgentPrompt />);

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'go');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(await screen.findByTestId('agent-failed')).toHaveAttribute(
      'data-failure-code',
      'unknown'
    );
    await userEvent.click(screen.getByTestId('agent-failed-toggle'));
    expect(screen.getByTestId('agent-failed-details')).toHaveTextContent(
      'something actually broke'
    );
    expect(screen.queryByTestId('agent-limit-reached')).not.toBeInTheDocument();
  });
});

describe('a conversation too large to send', () => {
  const tooLarge = () =>
    session('failed', {
      error:
        'This conversation has grown too large to send. Start a new one to carry on with what you were doing.',
      transcript: [said('user', 'earlier'), said('user', 'add a revenue chart')],
    });

  it('starts a new conversation with the message that failed', async () => {
    openConversation(tooLarge());
    const onStartNew = jest.fn(() => useStore.getState().agentNew());
    render(<AgentPrompt onStartNew={onStartNew} />);

    await userEvent.click(await screen.findByTestId('agent-failed-action'));

    expect(onStartNew).toHaveBeenCalled();
    expect(screen.getByLabelText('What should the agent do?')).toHaveValue('add a revenue chart');
    expect(screen.queryByTestId('agent-failed')).not.toBeInTheDocument();
  });

  it('works without a page to navigate', async () => {
    openConversation(tooLarge());
    render(<AgentPrompt />);

    await userEvent.click(await screen.findByText('Start a new conversation'));

    expect(useStore.getState().agentSession).toBeNull();
  });

  it('an ordinary failure offers no new conversation', async () => {
    openConversation(session('failed', { error: 'the provider said no' }));
    render(<AgentPrompt />);

    await screen.findByTestId('agent-failed');
    expect(screen.queryByTestId('agent-failed-action')).not.toBeInTheDocument();
  });
});

describe('a first message sent without a click (VIS-1759)', () => {
  const FIRST = 'Check the data in sales.';

  it('sends it once the project is found to have no conversation', async () => {
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('running'));
    const onAutoSent = jest.fn();

    render(<AgentPrompt autoSend={FIRST} onAutoSent={onAutoSent} />);

    expect(await screen.findByTestId('agent-stop')).toBeInTheDocument();
    expect(startAgentSession).toHaveBeenCalledTimes(1);
    expect(startAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: FIRST, sessionId: undefined })
    );
    expect(onAutoSent).toHaveBeenCalledTimes(1);
  });

  it('shows the conversation already open instead of sending again', async () => {
    openConversation(
      session('succeeded', { transcript: [said('user', FIRST), said('agent', 'Done.')] })
    );

    render(<AgentPrompt autoSend={FIRST} />);

    expect(await screen.findByTestId('agent-transcript')).toHaveTextContent('Done.');
    expect(startAgentSession).not.toHaveBeenCalled();
  });

  it('waits until the page is ready', async () => {
    render(<AgentPrompt autoSend={FIRST} ready={false} />);

    expect(await screen.findByTestId('agent-send')).toBeInTheDocument();
    expect(startAgentSession).not.toHaveBeenCalled();
  });

  it('waits for an unauthorized serve to be connected', async () => {
    fetchAuthorization.mockResolvedValue({ authorized: false, host: 'https://app.visivo.io' });

    render(<AgentPrompt autoSend={FIRST} />);

    expect(await screen.findByTestId('agent-authorize-button')).toBeInTheDocument();
    expect(startAgentSession).not.toHaveBeenCalled();
  });

  it('with no credit, it stops and keeps the message to send again', async () => {
    startAgentSession.mockResolvedValue({
      limitReached: 'This account is out of credit. Buy more to keep going.',
      limitReason: 'no_credit',
    });

    render(<AgentPrompt autoSend={FIRST} />);

    expect(await screen.findByTestId('agent-notice-no-credit')).toBeInTheDocument();
    expect(screen.getByLabelText('What should the agent do?')).toHaveValue(FIRST);
    expect(screen.getByTestId('agent-send')).toBeEnabled();
  });
});

describe('AgentPrompt — attachments', () => {
  const png = name => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });

  it('uploads a picked file and sends its id with the prompt', async () => {
    uploadAgentAttachment.mockResolvedValue({
      id: 'a1',
      name: 'bug.png',
      content_type: 'image/png',
      size: 4,
    });
    startAgentSession.mockResolvedValue({ session: session('running') });
    fetchAgentSession.mockResolvedValue(session('running'));
    render(<AgentPrompt />);

    await userEvent.upload(await screen.findByTestId('agent-attach-input'), png('bug.png'));
    expect(await screen.findByTestId('agent-attachment')).toHaveTextContent('bug.png');

    await userEvent.type(screen.getByLabelText('What should the agent do?'), 'why?');
    await userEvent.click(screen.getByTestId('agent-send'));

    expect(startAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: 'why?', attachments: ['a1'] })
    );
  });

  it('refuses an unsupported file without uploading it', async () => {
    render(<AgentPrompt />);
    const input = await screen.findByTestId('agent-attach-input');
    const exe = new File(['MZ'], 'tool.exe', { type: 'application/octet-stream' });

    await userEvent.upload(input, exe, { applyAccept: false });

    expect(uploadAgentAttachment).not.toHaveBeenCalled();
    expect(await screen.findByText(/tool.exe is not a supported file type/)).toBeInTheDocument();
  });
});

describe('when each turn was sent', () => {
  const at = new Date(2026, 11, 14, 15, 20).toISOString();

  it('shows the date and time in the top right of each turn', () => {
    render(
      <MemoryRouter future={futureFlags}>
        <Transcript
          entries={[
            { role: 'user', text: 'build a model', at },
            { role: 'agent', text: 'Built it.', at },
          ]}
        />
      </MemoryRouter>
    );

    const times = screen.getAllByTestId('agent-turn-time');
    expect(times).toHaveLength(2);
    expect(times[0]).toHaveAttribute('datetime', at);
    expect(times[0]).toHaveTextContent(/Dec 14.*3:20/);
  });

  it('shows no time for a turn without one', () => {
    render(
      <MemoryRouter future={futureFlags}>
        <Transcript entries={[{ role: 'user', text: 'build a model' }]} />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('agent-turn-time')).not.toBeInTheDocument();
  });
});
