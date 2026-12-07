import React, { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import { fetchRunLog } from '../../../api/runs';
import { ACTIVE_RUN_STATES } from '../../../stores/runStore';
import { diagnosticsFrom } from '../../../types/diagnostic';

export const RUN_POLL_MS = 3000;

const STATE_TEXT = {
  queued: 'Waiting to run…',
  running: 'Running…',
  succeeded: 'The run passed.',
  failed: 'The run failed.',
  canceled: 'The run was stopped.',
  cancelled: 'The run was stopped.',
};

function firstError(errorJson) {
  const [diagnostic] = diagnosticsFrom(errorJson);
  if (diagnostic) return diagnostic.message;
  const error = errorJson?.error ?? errorJson?.message;
  return typeof error === 'string' ? error.split('\n')[0] : null;
}

/** The run a reply links to: its state until it ends, and why it failed. */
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
    return <div className="h-10 animate-pulse bg-gray-50" data-testid="agent-embed-skeleton" />;
  }
  const active = ACTIVE_RUN_STATES.includes(data.state);
  const failed = data.state === 'failed';
  const reason = failed ? firstError(data.error_json) : null;
  return (
    <div className="flex items-start gap-2 px-3 py-2 text-xs" data-testid="agent-run-card">
      {active ? (
        <span className="mt-0.5 h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      ) : failed ? (
        <CancelIcon className="shrink-0 text-highlight" sx={{ fontSize: 16 }} />
      ) : (
        <CheckCircleIcon className="shrink-0 text-green-600" sx={{ fontSize: 16 }} />
      )}
      <div className="min-w-0">
        <div className="text-gray-800">{STATE_TEXT[data.state] || data.state}</div>
        {reason && <code className="mt-1 block break-words text-gray-600">{reason}</code>}
      </div>
    </div>
  );
}
