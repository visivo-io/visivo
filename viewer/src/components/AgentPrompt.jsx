import React, { useEffect, useRef, useState } from 'react';
import useStore from '../stores/store';
import { FiPaperclip, FiSend, FiSquare } from 'react-icons/fi';
import { cancelAgentSession, startAgentSession, uploadAgentAttachment } from '../api/agent';
import {
  ACCEPTED_EXTENSIONS,
  AttachmentChips,
  MAX_ATTACHMENTS,
  refusalFor,
} from './AgentAttachments';
import { isActiveAgentSession } from '../stores/agentStore';
import AgentToolCalls, { ActionRow } from './AgentToolCalls';
import AgentReply from './AgentReply';
import AgentObjectLink from './AgentObjectLink';
import EmbedCard from './agent/embeds/EmbedCard';
import { EMBED_BODIES } from './agent/embeds/embedBodies';
import {
  TurnEmbedsContext,
  embeddable,
  refKey,
  useEmbedPolicy,
  useTurnEmbeds,
} from './agent/embeds/AgentEmbedContext';
import { subscribe } from '../events/eventSource';
import { AGENT_ACTIVITY } from '../events/topics';
import AgentAuthorize from './AgentAuthorize';
import useAuthorization from '../hooks/useAuthorization';
import AgentFailure from './AgentFailure';
import { agentProgressLine, describeAgentFailure } from '../utils/agentFailureCopy';
import { turnTime } from './agent/turnTime';

/**
 * A conversation with the built-in loop.
 *
 * The loop runs in the background and this polls it, because a model call
 * takes as long as it takes — a request held open for one dies in whatever
 * proxy sits between. What the agent DOES appears in the activity log below;
 * this is what was said.
 *
 * Each turn carries the session id, so "now add a chart to that" has a
 * referent. The transcript comes from the server rather than being accumulated
 * here: a reload, a second tab, or a turn that started before this component
 * mounted all have to show the same conversation.
 *
 * Stop is a first-class control rather than a menu item: a running loop the
 * user cannot stop is not shippable, and the moment they want it is the moment
 * it is doing something they did not intend.
 */

const isActive = isActiveAgentSession;

const FIRST_PLACEHOLDER =
  'Ask for a source, model, insight, chart, table or dashboard, or a change to one.\n' +
  'e.g. “Add a model of revenue by month from the orders source and chart it on the sales dashboard”\n' +
  'Changes land as drafts you review in the Workspace before committing.';

const REPLY_PLACEHOLDER =
  'Reply, or ask for the next change, e.g. “make that a line chart” or “add it to the dashboard”';

/**
 * The open conversation, and the box to talk in.
 *
 * Which conversation is open is the store's (`agentSession`), set by whoever
 * owns the URL. With none open, the next message starts a new conversation,
 * sent with `startedOn`, and `onConversationStarted` is told its id.
 *
 * `autoSend` is sent once, as the first message, when `ready` says the page has
 * settled on there being no conversation to show; `onAutoSent` is told when it
 * goes. Onboarding uses it to start the first session without a click
 * (VIS-1759).
 */
const AgentPrompt = ({
  autoSend = null,
  onAutoSent,
  ready = true,
  startedOn = null,
  onConversationStarted,
  onStartNew,
  onOpenConversation,
} = {}) => {
  // Addressed per project, so the same component drives a local loop and a
  // cloud one without knowing which it has.
  const projectId = useStore(state => state.project?.id);
  const session = useStore(state => state.agentSession);
  const pollError = useStore(state => state.agentPollError);
  const agentWatch = useStore(state => state.agentWatch);
  const agentNew = useStore(state => state.agentNew);
  const agentForget = useStore(state => state.agentForget);
  const agentPollNow = useStore(state => state.agentPollNow);
  const agentStopWatching = useStore(state => state.agentStopWatching);
  const [prompt, setPrompt] = useState('');
  const [notice, setNotice] = useState(null);
  const [starting, setStarting] = useState(false);
  const [modelSource, setModelSource] = useState(null);
  const [attached, setAttached] = useState([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const uploading = attached.some(item => item.uploading);
  // One idea of "authorized", shared with Deploy (VIS-1377). Until this the
  // tab's answer to a first-time user was the resolver's BYO error.
  const {
    authorized,
    host,
    working: authorizing,
    message: authMessage,
    authorize,
  } = useAuthorization();
  const autoSent = useRef(false);

  // The poll belongs to whatever is showing it: resumed on mount, stopped on
  // unmount.
  useEffect(() => {
    const open = useStore.getState().agentSession;
    if (isActive(open)) agentWatch(open, projectId);
    return agentStopWatching;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (pollError) setNotice({ kind: 'error', context: 'poll', text: pollError });
  }, [pollError]);

  // A push only brings the next poll forward; with no socket it never fires.
  useEffect(() => subscribe(AGENT_ACTIVITY, () => agentPollNow()), [agentPollNow]);

  // The box sits under the conversation, so bring it into view when the tab
  // opens on one and each time it grows: the latest exchange is just above it.
  const box = useRef(null);
  const turns = session?.transcript?.length || 0;
  const working = isActive(session);
  useEffect(() => {
    if (turns > 0) box.current?.scrollIntoView?.({ block: 'end' });
  }, [turns, working]);

  // A notice is about the conversation it was given in. Switching to another
  // clears it, unless this box made the switch while saying something.
  const switchedHere = useRef(false);
  useEffect(() => {
    if (switchedHere.current) {
      switchedHere.current = false;
      return;
    }
    setNotice(null);
  }, [session?.id]);

  const onSend = () => send(prompt.trim());

  const attach = files => {
    const room = MAX_ATTACHMENTS - attached.length;
    const chosen = Array.from(files || []);
    if (chosen.length > room) {
      setNotice({ kind: 'attach', text: `Attach at most ${MAX_ATTACHMENTS} files to one message.` });
    }
    chosen.slice(0, Math.max(room, 0)).forEach(file => {
      const refusal = refusalFor(file);
      if (refusal) {
        setNotice({ kind: 'attach', text: refusal });
        return;
      }
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      setAttached(items => [...items, { key, name: file.name, size: file.size, uploading: true }]);
      uploadAgentAttachment({ projectId, file })
        .then(stored =>
          setAttached(items => items.map(item => (item.key === key ? { ...stored, key } : item)))
        )
        .catch(error => {
          setAttached(items => items.filter(item => item.key !== key));
          setNotice({ kind: 'attach', text: error.message });
        });
    });
  };

  const detach = removed => setAttached(items => items.filter(item => item.key !== removed.key));

  const send = async asked => {
    if (!asked || starting || uploading) return;
    setStarting(true);
    setNotice(null);
    try {
      const result = await startAgentSession({
        projectId,
        prompt: asked,
        sessionId: session?.id,
        ...(startedOn ? { startedOn } : {}),
        ...(attached.length ? { attachments: attached.map(item => item.id) } : {}),
      });
      if (result.unconfigured) {
        setNotice({ kind: 'configure', text: result.unconfigured });
        return;
      }
      if (result.limitReached) {
        // `no_credit` is its own kind, not a flavour of 'limit'. An empty
        // balance is a thing to do something about — the message says to buy
        // more — where a period cap is a thing to wait out, and they should
        // not look the same.
        setNotice({
          kind: result.limitReason === 'no_credit' ? 'no-credit' : 'limit',
          text: result.limitReached,
        });
        return;
      }
      if (result.sessionGone) {
        // Drop the dead id so the next Send starts a conversation rather than
        // failing the same way again.
        if (session) agentForget(session.id);
        switchedHere.current = true;
        agentNew();
        setNotice({ kind: 'gone', text: `${result.sessionGone} Send again to start a new one.` });
        return;
      }
      if (result.busy) {
        const running = result.busy.session;
        setNotice({
          kind: 'busy',
          text: result.busy.message || 'An agent is already working. Stop it first.',
          action:
            running && running.id !== session?.id
              ? { label: `Open “${running.title || 'the running conversation'}”`, id: running.id }
              : null,
        });
        return;
      }
      setPrompt('');
      setAttached([]);
      const isNew = !session;
      agentWatch(result.session, projectId);
      setModelSource(result.session.model_source || null);
      if (isNew) onConversationStarted?.(result.session);
    } catch (error) {
      setNotice({ kind: 'error', context: 'start', text: error.message });
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!autoSend || autoSent.current || !ready || authorized !== true) return;
    if (session) return;
    autoSent.current = true;
    // In the box too, so a refusal (no credit, no key) leaves it there to send
    // again once that is fixed.
    setPrompt(autoSend);
    send(autoSend);
    onAutoSent?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSend, ready, authorized, session]);

  const onStop = async () => {
    if (!session) return;
    try {
      const result = await cancelAgentSession(session.id, projectId);
      agentWatch(result.session, projectId);
    } catch (error) {
      setNotice({ kind: 'error', context: 'stop', text: error.message });
    }
  };

  // A conversation too large to send can only carry on in a new one, with the
  // message that failed ready to send again.
  const startNewWith = draft => {
    setPrompt(draft || '');
    if (onStartNew) onStartNew();
    else agentNew();
  };
  const openRunning = id => {
    if (onOpenConversation) onOpenConversation(id);
  };

  const running = isActive(session);
  const ended =
    Boolean(session) && !running && session.state !== 'queued' && session.state !== 'succeeded';

  // Not signed in and nothing said yet: offer the one click that fixes it
  // rather than a prompt box that will answer with instructions. Once there
  // IS a conversation the box stays, because hiding someone's transcript
  // behind a login is worse than a Send that explains itself.
  if (authorized === false && !session) {
    return (
      <AgentAuthorize
        host={host}
        working={authorizing}
        message={authMessage}
        onAuthorize={authorize}
      />
    );
  }

  return (
    <div
      className={`bg-white border rounded-lg p-4 mb-4 ${
        dragging ? 'border-primary' : 'border-gray-200'
      }`}
      data-testid="agent-prompt"
      onDragOver={event => {
        if (running || !event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        setDragging(false);
        if (running || !event.dataTransfer?.files?.length) return;
        event.preventDefault();
        attach(event.dataTransfer.files);
      }}
    >
      {(turns > 0 || ended) && (
        <div className="mb-3">
          {turns > 0 && <Transcript entries={session.transcript} running={running} />}
          {ended && <Outcome session={session} onStartNew={startNewWith} />}
        </div>
      )}

      <label htmlFor="agent-prompt-input" className="sr-only">
        What should the agent do?
      </label>
      <textarea
        id="agent-prompt-input"
        value={prompt}
        onChange={event => setPrompt(event.target.value)}
        onPaste={event => {
          const files = event.clipboardData?.files;
          if (files?.length) {
            event.preventDefault();
            attach(files);
          }
        }}
        onKeyDown={event => {
          // Enter sends; Shift+Enter is a newline. A prompt is usually one
          // line, and reaching for the mouse to send it is friction.
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSend();
          }
        }}
        disabled={running}
        rows={3}
        placeholder={session?.transcript?.length ? REPLY_PLACEHOLDER : FIRST_PLACEHOLDER}
        className="w-full resize-y rounded-md border border-gray-300 p-2 text-sm focus:border-primary focus:outline-none disabled:bg-gray-50 disabled:text-gray-400"
      />

      <AttachmentChips items={attached} onRemove={detach} />
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPTED_EXTENSIONS.join(',')}
        className="hidden"
        data-testid="agent-attach-input"
        onChange={event => {
          attach(event.target.files);
          event.target.value = '';
        }}
      />

      <div className="flex items-center gap-3 mt-2">
        {running ? (
          <button
            onClick={onStop}
            data-testid="agent-stop"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-highlight rounded-md hover:bg-highlight-700 focus:outline-none"
          >
            <FiSquare size={13} /> Stop
          </button>
        ) : (
          <button
            onClick={onSend}
            disabled={!prompt.trim() || starting || uploading}
            data-testid="agent-send"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-primary rounded-md hover:bg-primary-700 focus:outline-none disabled:bg-gray-300"
          >
            <FiSend size={13} /> {starting ? 'Starting…' : 'Send'}
          </button>
        )}
        {!running && (
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={attached.length >= MAX_ATTACHMENTS}
            className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 disabled:text-gray-300"
            title="Attach images or text files (up to 5, 10 MB each)"
            data-testid="agent-attach"
          >
            <FiPaperclip size={14} /> Attach
          </button>
        )}
        {running && (
          <span className="text-sm text-gray-500" data-testid="agent-working">
            {agentProgressLine(session.state)}
          </span>
        )}
      </div>

      {notice?.kind === 'error' && (
        <AgentFailure
          error={notice.text}
          context={notice.context}
          className="mt-3"
          testId="agent-notice-error"
        />
      )}
      {notice && notice.kind !== 'error' && (
        <div
          className={`mt-3 rounded-md p-3 text-sm ${
            // Both of these are "here is what to do", so they read as
            // information. The rest are things that went wrong.
            notice.kind === 'configure' || notice.kind === 'no-credit'
              ? 'bg-blue-50 text-blue-900 whitespace-pre-line'
              : 'bg-highlight-50 text-highlight-900'
          }`}
          data-testid={`agent-notice-${notice.kind}`}
        >
          {notice.text}
          {notice.action && onOpenConversation && (
            <button
              type="button"
              onClick={() => openRunning(notice.action.id)}
              className="ml-2 font-medium underline"
              data-testid={`agent-notice-${notice.kind}-action`}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      )}

      {modelSource && (
        <div className="mt-2 text-xs text-gray-400" data-testid="agent-model-source">
          {modelSource === 'visivo_cloud'
            ? 'Using your Visivo account — see Agent Usage for what it costs.'
            : 'Using your own API key.'}
        </div>
      )}
      <div ref={box} aria-hidden="true" />
    </div>
  );
};

/** Runs of consecutive calls become one group; text stays between them. */
function group(items) {
  const groups = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (item.kind === 'text') {
      groups.push({ kind: 'text', text: item.text });
    } else if (item.kind === 'run') {
      groups.push({ kind: 'run', run: item.run });
    } else if (last?.kind === 'actions') {
      last.actions.push(item.action);
    } else {
      groups.push({ kind: 'actions', actions: [item.action] });
    }
  }
  return groups;
}

/**
 * One run of calls, collapsible on its own.
 *
 * Open/closed is state, not a prop: a remounted `<details>` loses it.
 */
function ToolGroup({ actions, startOpen }) {
  const [open, setOpen] = useState(startOpen);
  const failed = actions.filter(action => action.outcome === 'error').length;
  const running = actions.filter(action => action.outcome === 'pending').length;
  return (
    <details
      className="my-1 rounded border border-gray-200 bg-white"
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
      data-testid="agent-timeline-group"
    >
      <summary className="cursor-pointer select-none px-2 py-1 text-xs text-gray-500 hover:text-gray-700">
        {actions.length} tool call{actions.length === 1 ? '' : 's'}
        {running > 0 && (
          <span className="ml-2 text-gray-400" data-testid="agent-timeline-running">
            working…
          </span>
        )}
        {failed > 0 && <span className="ml-2 text-highlight-700">{failed} failed</span>}
      </summary>
      <ul className="border-t border-gray-100">
        {actions.map((action, index) => (
          <ActionRow key={action.id ?? index} action={action} />
        ))}
      </ul>
    </details>
  );
}

const RUN_STATE_TEXT = {
  succeeded: 'Run passed',
  failed: 'Run failed',
  cancelled: 'Run cancelled',
};

/** The run a turn started: a card where the page allows one, else a pill and how it ended. */
function TimelineRun({ run }) {
  const allowed = useTurnEmbeds();
  const object = { type: 'run', name: run.id };
  if (allowed.has(refKey(object))) {
    return <EmbedCard object={object} {...EMBED_BODIES.run} />;
  }
  return (
    <div className="my-1 flex items-center gap-2 text-xs text-gray-500" data-testid="agent-timeline-run">
      <AgentObjectLink object={object} />
      <span>{RUN_STATE_TEXT[run.state] || 'Run started'}</span>
    </div>
  );
}

/** What a turn said and the calls it made, in order. `live` while it is running. */
export function AgentTimeline({ items, live = true }) {
  const groups = group(items);
  return (
    <div className="space-y-1" data-testid="agent-timeline">
      {/* Keyed by position, namespaced by kind: groups only ever append, so a
          group already on screen keeps its component — and therefore whether
          it was collapsed. */}
      {groups.map((entry, index) =>
        entry.kind === 'text' ? (
          <AgentReply
            key={`text-${index}`}
            text={entry.text}
            data-testid="agent-timeline-text"
          />
        ) : entry.kind === 'run' ? (
          <TimelineRun key={`run-${index}`} run={entry.run} />
        ) : (
          <ToolGroup
            key={`actions-${index}`}
            actions={entry.actions}
            startOpen={live && index === groups.length - 1}
          />
        )
      )}
    </div>
  );
}

/** A turn's block references and runs, in the order they appear. */
const turnRefs = entry => [
  ...(entry.refs || []),
  ...(entry.items || [])
    .filter(item => item.kind === 'run' && item.run?.id)
    .map(item => ({ type: 'run', name: item.run.id, block: true })),
];

/** One turn of the conversation, with the cards the page allows for it. */
function Turn({ entry }) {
  const policy = useEmbedPolicy();
  return (
    <TurnEmbedsContext.Provider value={embeddable(turnRefs(entry), policy)}>
      <div
        className={
          entry.role === 'user'
            ? 'rounded-md bg-gray-100 p-3 text-sm text-gray-900'
            : 'rounded-md bg-gray-50 p-3 text-sm text-gray-800'
        }
        data-testid={`agent-turn-${entry.role}`}
      >
        <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-gray-400">
          <span className="font-semibold uppercase tracking-wide">
            {entry.role === 'user' ? 'You' : 'Agent'}
          </span>
          {entry.at && (
            <time
              dateTime={entry.at}
              title={new Date(entry.at).toLocaleString()}
              data-testid="agent-turn-time"
            >
              {turnTime(entry.at)}
            </time>
          )}
        </div>
        {/* Above the answer, so a turn reads as ask -> work -> result. An
            answer with no visible work is what made the agent look like it
            had done nothing. */}
        {entry.role === 'agent' && entry.items?.length ? (
          <AgentTimeline items={entry.items} live={Boolean(entry.pending)} />
        ) : (
          <>
            <AgentToolCalls actions={entry.actions} />
            {entry.role === 'user' ? (
              <>
                <p className="whitespace-pre-wrap">{entry.text}</p>
                <AttachmentChips items={entry.attachments} />
              </>
            ) : (
              <AgentReply text={entry.text} data-testid="agent-reply" />
            )}
          </>
        )}
      </div>
    </TurnEmbedsContext.Provider>
  );
}

/** What was said, oldest first — the shape a conversation is read in. */
export function Transcript({ entries, running }) {
  return (
    <div className="space-y-2" data-testid="agent-transcript">
      {entries.map((entry, index) => (
        <Turn key={index} entry={entry} />
      ))}
      {running && !entries.some(entry => entry.pending) && (
        <div className="px-3 text-sm text-gray-400" data-testid="agent-thinking">
          Thinking…
        </div>
      )}
    </div>
  );
}

const lastAsked = session =>
  [...(session.transcript || [])].reverse().find(entry => entry.role === 'user')?.text || '';

function Outcome({ session, onStartNew }) {
  if (session.state === 'cancelled') {
    return (
      <div className="mt-3 text-sm text-gray-500" data-testid="agent-cancelled">
        Stopped. Anything it had already written is still there as a draft.
      </div>
    );
  }
  // A spend limit is not a broken agent, and the same word arrives whether the
  // turn was refused before it started or ran into the limit mid-way.
  if (session.action === 'inference_limit_reached') {
    return (
      <div
        className="mt-3 rounded-md bg-blue-50 p-3 text-sm text-blue-900"
        data-testid="agent-limit-reached"
      >
        {session.error}
      </div>
    );
  }
  const tooLarge = describeAgentFailure(session.error, 'turn').code === 'too_large';
  return (
    <AgentFailure
      error={session.error}
      className="mt-3"
      testId="agent-failed"
      action={
        tooLarge
          ? { label: 'Start a new conversation', onClick: () => onStartNew(lastAsked(session)) }
          : null
      }
    />
  );
}

export default AgentPrompt;
