import React, { useEffect, useRef, useState } from 'react';
import { PiChatCircle, PiMagnifyingGlass, PiPencilSimple, PiPlus, PiTrash } from 'react-icons/pi';
import { getTypeIcon } from '../views/common/objectTypeConfigs';
import { relativeTime } from './relativeTime';

const SEARCH_DELAY_MS = 250;

const titleOf = conversation =>
  conversation.title || conversation.prompt || 'New conversation';

function StartedOn({ startedOn }) {
  if (!startedOn) return null;
  const Icon = startedOn.type ? getTypeIcon(startedOn.type) : PiChatCircle;
  const label = startedOn.name || startedOn.label;
  if (!label) return null;
  return (
    <span className="flex min-w-0 items-center gap-1" data-testid="conversation-started-on">
      <Icon className="shrink-0" size={13} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}

function RenameInput({ initial, onSave, onCancel }) {
  const [value, setValue] = useState(initial);
  const input = useRef(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const save = () => {
    const title = value.trim();
    if (!title || title === initial) onCancel();
    else onSave(title);
  };
  return (
    <input
      ref={input}
      aria-label="Conversation title"
      value={value}
      onChange={event => setValue(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          save();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
      onBlur={save}
      className="w-full rounded border border-gray-300 px-1 py-0.5 text-sm focus:border-primary focus:outline-none"
    />
  );
}

function ConversationRow({ conversation, open, onOpen, onRename, onDelete }) {
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = titleOf(conversation);

  if (confirming) {
    return (
      <li
        className="border-b border-gray-100 bg-highlight-50 px-3 py-2 text-sm"
        data-testid="conversation-delete-confirm"
      >
        <p className="text-gray-800">Delete “{title}”?</p>
        <div className="mt-1 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setConfirming(false);
              onDelete(conversation.id);
            }}
            className="rounded bg-highlight px-2 py-0.5 text-xs font-medium text-white hover:bg-highlight-700"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="rounded px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100"
          >
            Cancel
          </button>
        </div>
      </li>
    );
  }

  return (
    <li
      className={`group relative border-b border-gray-100 ${open ? 'bg-primary-50' : 'hover:bg-gray-50'}`}
      data-testid="conversation-row"
      aria-current={open ? 'true' : undefined}
    >
      {renaming ? (
        <div className="px-3 py-2">
          <RenameInput
            initial={title}
            onSave={value => {
              setRenaming(false);
              onRename(conversation.id, value);
            }}
            onCancel={() => setRenaming(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(conversation.id)}
          className="block w-full px-3 py-2 pr-14 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="block truncate text-sm font-medium text-gray-900">{title}</span>
          <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-gray-500">
            <StartedOn startedOn={conversation.started_on} />
            <span className="shrink-0">{relativeTime(conversation.updated_at)}</span>
          </span>
        </button>
      )}
      {!renaming && (
        <div className="absolute right-2 top-2 hidden gap-1 group-focus-within:flex group-hover:flex">
          <button
            type="button"
            onClick={() => setRenaming(true)}
            aria-label={`Rename ${title}`}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <PiPencilSimple size={14} />
          </button>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete ${title}`}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-highlight-700"
          >
            <PiTrash size={14} />
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * The person's conversations on this project: New, search, and a row each.
 */
export default function ConversationList({
  conversations,
  openId,
  listState,
  hasMore,
  onSearch,
  onLoadMore,
  onOpen,
  onNew,
  onRename,
  onDelete,
}) {
  const [query, setQuery] = useState('');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    const timer = setTimeout(() => onSearch(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const searching = Boolean(query.trim());
  const empty = listState === 'loaded' && conversations.length === 0;

  return (
    <nav aria-label="Conversations" className="flex h-full min-h-0 flex-col bg-white">
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <h2 className="text-sm font-semibold text-gray-900">Conversations</h2>
        <button
          type="button"
          onClick={onNew}
          data-testid="conversation-new"
          className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
        >
          <PiPlus size={12} /> New
        </button>
      </div>
      <div className="px-3 pb-2">
        <label className="flex items-center gap-2 rounded-md border border-gray-300 px-2 py-1 text-sm text-gray-500 focus-within:border-primary">
          <PiMagnifyingGlass size={14} aria-hidden="true" />
          <span className="sr-only">Search conversations</span>
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Search conversations"
            className="w-full border-0 bg-transparent p-0 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-0"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-gray-100">
        {listState === 'error' && (
          <p className="px-3 py-2 text-sm text-highlight-700" data-testid="conversations-error">
            Could not load your conversations.
          </p>
        )}
        {empty && (
          <p className="px-3 py-4 text-sm text-gray-500" data-testid="conversations-empty">
            {searching
              ? 'No conversations match.'
              : 'No conversations yet. Ask the agent something to start one.'}
          </p>
        )}
        <ul>
          {conversations.map(conversation => (
            <ConversationRow
              key={conversation.id}
              conversation={conversation}
              open={conversation.id === openId}
              onOpen={onOpen}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))}
        </ul>
        {hasMore && (
          <button
            type="button"
            onClick={onLoadMore}
            className="w-full px-3 py-2 text-left text-sm text-primary hover:underline"
          >
            Show more
          </button>
        )}
      </div>
    </nav>
  );
}
