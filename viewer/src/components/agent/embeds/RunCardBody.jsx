import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { fetchRunLog } from '../../../api/runs';
import { ACTIVE_RUN_STATES } from '../../../stores/runStore';
import { diagnosticsFrom } from '../../../types/diagnostic';
import { viewerPath } from '../../../contexts/viewerBase';
import { refPath } from '../agentRefs';

export const RUN_POLL_MS = 3000;

const STATE_TEXT = {
  queued: 'Waiting to run…',
  running: 'Running…',
  succeeded: 'The run passed',
  failed: 'The run failed',
  canceled: 'The run was stopped',
  cancelled: 'The run was stopped',
};

function firstError(errorJson) {
  const [diagnostic] = diagnosticsFrom(errorJson);
  if (diagnostic) return diagnostic.message;
  const error = errorJson?.error ?? errorJson?.message;
  return typeof error === 'string' ? error.split('\n')[0] : null;
}

function StateIcon({ state }) {
  if (ACTIVE_RUN_STATES.includes(state)) {
    return (
      <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    );
  }
  if (state === 'failed') {
    return <CancelIcon className="shrink-0 text-highlight" sx={{ fontSize: 16 }} />;
  }
  return <CheckCircleIcon className="shrink-0 text-green-600" sx={{ fontSize: 16 }} />;
}

/** The run a reply links to, on one line: its state until it ends, and why it failed. */
export default function RunCardBody({ object, onMissing }) {
  const { data, error } = useQuery({
    queryKey: ['agent-run', object.name],
    queryFn: () => fetchRunLog(object.name),
    refetchInterval: query =>
      ACTIVE_RUN_STATES.includes(query.state.data?.state) ? RUN_POLL_MS : false,
  });
  useEffect(() => {
    if (error) onMissing();
  }, [error, onMissing]);

  if (!data) {
    return <div className="h-9 animate-pulse bg-gray-50" data-testid="agent-embed-skeleton" />;
  }
  const reason = data.state === 'failed' ? firstError(data.error_json) : null;
  return (
    <div data-testid="agent-run-card">
      <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs">
        <StateIcon state={data.state} />
        <b className="min-w-0 flex-1 truncate font-semibold text-gray-900">
          {STATE_TEXT[data.state] || data.state}
        </b>
        <Link
          to={viewerPath(refPath(object))}
          className="inline-flex items-center gap-0.5 whitespace-nowrap text-primary hover:underline"
        >
          Open run
          <OpenInNewIcon sx={{ fontSize: 12 }} />
        </Link>
      </div>
      {reason && (
        <code className="block break-words border-t border-gray-100 px-3 py-2 text-xs text-gray-600">
          {reason}
        </code>
      )}
    </div>
  );
}
