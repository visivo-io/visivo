import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConversationList from './ConversationList';

const conversation = (id, extra = {}) => ({
  id,
  title: `Conversation ${id}`,
  state: 'succeeded',
  updated_at: new Date().toISOString(),
  started_on: null,
  ...extra,
});

const renderList = (props = {}) => {
  const handlers = {
    onSearch: jest.fn(),
    onLoadMore: jest.fn(),
    onOpen: jest.fn(),
    onNew: jest.fn(),
    onRename: jest.fn(),
    onDelete: jest.fn(),
  };
  render(
    <ConversationList
      conversations={[conversation('a'), conversation('b')]}
      openId="a"
      listState="loaded"
      hasMore={false}
      {...handlers}
      {...props}
    />
  );
  return handlers;
};

describe('ConversationList', () => {
  it('lists each conversation and marks the open one', () => {
    renderList();

    const rows = screen.getAllByTestId('conversation-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(rows[1]).not.toHaveAttribute('aria-current');
  });

  it('shows where a conversation started', () => {
    renderList({
      conversations: [conversation('a', { started_on: { type: 'dashboard', name: 'Sales' } })],
    });

    expect(screen.getByTestId('conversation-started-on')).toHaveTextContent('Sales');
  });

  it('falls back to the prompt, then a placeholder, for a conversation with no title', () => {
    renderList({
      conversations: [
        conversation('a', { title: null, prompt: 'chart revenue' }),
        conversation('b', { title: null, prompt: '' }),
      ],
    });

    expect(screen.getByText('chart revenue')).toBeInTheDocument();
    expect(screen.getByText('New conversation')).toBeInTheDocument();
  });

  it('opens a conversation when its row is clicked', async () => {
    const { onOpen } = renderList();

    await userEvent.click(screen.getByText('Conversation b'));

    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('starts a new conversation', async () => {
    const { onNew } = renderList();

    await userEvent.click(screen.getByTestId('conversation-new'));

    expect(onNew).toHaveBeenCalled();
  });

  it('searches once typing pauses', async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { onSearch } = renderList();

    await user.type(screen.getByPlaceholderText('Search conversations'), 'rev');
    expect(onSearch).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(300));

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('rev');
    jest.useRealTimers();
  });

  it('renames with Enter', async () => {
    const { onRename } = renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Rename Conversation b' }));
    const input = screen.getByLabelText('Conversation title');
    await userEvent.clear(input);
    await userEvent.type(input, 'Revenue work{Enter}');

    expect(onRename).toHaveBeenCalledWith('b', 'Revenue work');
  });

  it('Escape leaves the title as it was', async () => {
    const { onRename } = renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Rename Conversation b' }));
    await userEvent.type(screen.getByLabelText('Conversation title'), ' more{Escape}');

    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Conversation title')).not.toBeInTheDocument();
  });

  it('asks before deleting', async () => {
    const { onDelete } = renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Delete Conversation b' }));
    const confirm = screen.getByTestId('conversation-delete-confirm');
    expect(onDelete).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));

    expect(onDelete).toHaveBeenCalledWith('b');
  });

  it('cancelling a delete keeps the conversation', async () => {
    const { onDelete } = renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Delete Conversation b' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('conversation-row')).toHaveLength(2);
  });

  it('says when there are none yet', () => {
    renderList({ conversations: [] });

    expect(screen.getByTestId('conversations-empty')).toHaveTextContent('No conversations yet');
  });

  it('says when it could not load them', () => {
    renderList({ conversations: [], listState: 'error' });

    expect(screen.getByTestId('conversations-error')).toBeInTheDocument();
  });

  it('offers more when there is another page', async () => {
    const { onLoadMore } = renderList({ hasMore: true });

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(onLoadMore).toHaveBeenCalled();
  });
});
