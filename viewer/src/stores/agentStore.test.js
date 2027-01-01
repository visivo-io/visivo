import { create } from 'zustand';
import createAgentSlice from './agentStore';
import {
  deleteAgentSession,
  fetchAgentSession,
  listAgentSessionsPage,
  renameAgentSession,
} from '../api/agent';

jest.mock('../api/agent', () => ({
  deleteAgentSession: jest.fn(),
  fetchAgentSession: jest.fn(),
  listAgentSessionsPage: jest.fn(),
  renameAgentSession: jest.fn(),
}));

const makeStore = (extra = {}) =>
  create((set, get) => ({ ...createAgentSlice(set, get), ...extra }));

const conversation = (id, state = 'succeeded', extra = {}) => ({
  id,
  state,
  title: `Conversation ${id}`,
  transcript: [],
  ...extra,
});

let store;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  store = makeStore();
});

afterEach(() => {
  store.getState().agentStopWatching();
  jest.useRealTimers();
});

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('the list', () => {
  it('loads a page and remembers where the next one starts', async () => {
    listAgentSessionsPage.mockResolvedValue({ sessions: [{ id: 'a' }], nextCursor: 'c1' });

    await store.getState().agentLoadConversations({ projectId: 'p' });

    expect(store.getState().agentConversations).toEqual([{ id: 'a' }]);
    expect(store.getState().agentNextCursor).toBe('c1');
    expect(store.getState().agentListState).toBe('loaded');
  });

  it('appends the next page without repeating a conversation', async () => {
    listAgentSessionsPage
      .mockResolvedValueOnce({ sessions: [{ id: 'a' }, { id: 'b' }], nextCursor: 'c1' })
      .mockResolvedValueOnce({ sessions: [{ id: 'b' }, { id: 'c' }], nextCursor: null });

    await store.getState().agentLoadConversations({ projectId: 'p' });
    await store.getState().agentLoadMore({ projectId: 'p' });

    expect(store.getState().agentConversations.map(c => c.id)).toEqual(['a', 'b', 'c']);
    expect(listAgentSessionsPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'c1' })
    );
  });

  it('ignores an answer to a search that has since changed', async () => {
    let answerOld;
    listAgentSessionsPage
      .mockReturnValueOnce(new Promise(resolve => (answerOld = resolve)))
      .mockResolvedValueOnce({ sessions: [{ id: 'new' }], nextCursor: null });

    const old = store.getState().agentLoadConversations({ query: 'old' });
    await store.getState().agentLoadConversations({ query: 'new' });
    answerOld({ sessions: [{ id: 'stale' }], nextCursor: null });
    await old;

    expect(store.getState().agentConversations).toEqual([{ id: 'new' }]);
  });

  it('says when it could not be read', async () => {
    listAgentSessionsPage.mockRejectedValue(new Error('offline'));

    await store.getState().agentLoadConversations();

    expect(store.getState().agentListState).toBe('error');
  });
});

describe('the open conversation', () => {
  it('opens one by id', async () => {
    fetchAgentSession.mockResolvedValue(conversation('a'));

    expect(await store.getState().agentOpen('a', 'p')).toEqual(conversation('a'));
    expect(store.getState().agentSession.id).toBe('a');
    expect(fetchAgentSession).toHaveBeenCalledWith('a', 'p');
  });

  it('resolves to null and drops it from the list when it is gone', async () => {
    store.setState({ agentConversations: [{ id: 'a' }] });
    fetchAgentSession.mockResolvedValue(null);

    expect(await store.getState().agentOpen('a')).toBeNull();
    expect(store.getState().agentConversations).toEqual([]);
    expect(store.getState().agentSession).toBeNull();
  });

  it('polls a running conversation until it settles, then checks the draft', async () => {
    const checkCommitStatus = jest.fn();
    store = makeStore({ checkCommitStatus });
    fetchAgentSession
      .mockResolvedValueOnce(conversation('a', 'running'))
      .mockResolvedValueOnce(conversation('a', 'running'))
      .mockResolvedValue(conversation('a', 'succeeded', { output: 'done' }));

    await store.getState().agentOpen('a');
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();

    expect(store.getState().agentSession.state).toBe('succeeded');
    expect(checkCommitStatus).toHaveBeenCalledTimes(1);
    const calls = fetchAgentSession.mock.calls.length;
    jest.advanceTimersByTime(3000);
    await flush();
    expect(fetchAgentSession).toHaveBeenCalledTimes(calls);
  });

  it('does not poll a finished one', async () => {
    fetchAgentSession.mockResolvedValue(conversation('a'));

    await store.getState().agentOpen('a');
    jest.advanceTimersByTime(3000);
    await flush();

    expect(fetchAgentSession).toHaveBeenCalledTimes(1);
  });

  it('gives up polling after repeated failures and says so', async () => {
    fetchAgentSession.mockRejectedValue(new Error('down'));

    store.getState().agentWatch(conversation('a', 'running'));
    for (let i = 0; i < 6; i += 1) {
      await flush();
      jest.advanceTimersByTime(1000);
    }
    await flush();

    expect(store.getState().agentPollError).toBe('down');
  });

  it('new clears the open conversation and stops its poll', async () => {
    fetchAgentSession.mockResolvedValue(conversation('a', 'running'));
    store.getState().agentWatch(conversation('a', 'running'));
    await flush();

    store.getState().agentNew();
    const calls = fetchAgentSession.mock.calls.length;
    jest.advanceTimersByTime(3000);
    await flush();

    expect(store.getState().agentSession).toBeNull();
    expect(fetchAgentSession).toHaveBeenCalledTimes(calls);
  });

  it('a conversation it is shown joins the top of the list, without its transcript', () => {
    store.setState({ agentConversations: [{ id: 'old' }] });

    store.getState().agentWatch(conversation('new', 'succeeded', { transcript: [{ text: 'x' }] }));

    expect(store.getState().agentConversations.map(c => c.id)).toEqual(['new', 'old']);
    expect(store.getState().agentConversations[0].transcript).toBeUndefined();
  });
});

describe('the order of the list', () => {
  it('opening a conversation does not move it', () => {
    store.setState({
      agentConversations: [
        { id: 'a', updated_at: '2026-01-02' },
        { id: 'b', updated_at: '2026-01-01' },
      ],
    });

    store.getState().agentWatch(conversation('b', 'succeeded', { updated_at: '2026-01-01' }));

    expect(store.getState().agentConversations.map(c => c.id)).toEqual(['a', 'b']);
  });

  it('new activity moves it to the top', () => {
    store.setState({
      agentConversations: [
        { id: 'a', updated_at: '2026-01-02' },
        { id: 'b', updated_at: '2026-01-01' },
      ],
    });

    store.getState().agentWatch(conversation('b', 'succeeded', { updated_at: '2026-01-03' }));

    expect(store.getState().agentConversations.map(c => c.id)).toEqual(['b', 'a']);
  });
});

describe('rename and delete', () => {
  it('renames in the list and in the open conversation', async () => {
    store.setState({
      agentConversations: [{ id: 'a', title: 'Old' }],
      agentSession: conversation('a'),
    });
    renameAgentSession.mockResolvedValue({ id: 'a', title: 'New' });

    await store.getState().agentRename('a', 'New', 'p');

    expect(store.getState().agentConversations[0].title).toBe('New');
    expect(store.getState().agentSession.title).toBe('New');
  });

  it('deleting the open conversation leaves nothing open', async () => {
    store.setState({
      agentConversations: [{ id: 'a' }, { id: 'b' }],
      agentSession: conversation('a'),
    });
    deleteAgentSession.mockResolvedValue();

    await store.getState().agentDelete('a', 'p');

    expect(store.getState().agentConversations).toEqual([{ id: 'b' }]);
    expect(store.getState().agentSession).toBeNull();
  });
});

describe('the column', () => {
  const settle = async turn => {
    const _refreshNamedChildren = jest.fn();
    store = makeStore({ _refreshNamedChildren });
    fetchAgentSession
      .mockResolvedValueOnce(conversation('a', 'running'))
      .mockResolvedValue(conversation('a', 'succeeded', { transcript: [turn] }));
    await store.getState().agentOpen('a');
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();
    expect(store.getState().agentSession.state).toBe('succeeded');
    return _refreshNamedChildren;
  };
  const call = (tool, outcome = 'ok') => ({ kind: 'action', action: { tool, outcome } });

  it('refreshes the page beside it once a turn that wrote has ended', async () => {
    expect(await settle({ items: [call('write_chart')] })).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['only read', call('read_chart')],
    ['failed to write', call('write_chart', 'error')],
  ])('leaves the page alone after a turn that %s', async (_, item) => {
    expect(await settle({ items: [item] })).not.toHaveBeenCalled();
  });

  it('remembers open across a reload, and takes the keyboard only when opened by hand', () => {
    store.getState().setAgentColumnOpen(true);
    expect(store.getState().takeAgentColumnFocus()).toBe(true);
    expect(store.getState().takeAgentColumnFocus()).toBe(false);

    const reloaded = makeStore();
    expect(reloaded.getState().agentColumnOpen).toBe(true);
    expect(reloaded.getState().takeAgentColumnFocus()).toBe(false);

    store.getState().setAgentColumnOpen(false);
    expect(makeStore().getState().agentColumnOpen).toBe(false);
  });
});
