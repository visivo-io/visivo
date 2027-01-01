import React, { Suspense, lazy } from 'react';
import { useAgentColumn, useAgentColumnBackground } from './useAgentColumn';

const AgentColumn = lazy(() => import('./AgentColumn'));

/**
 * A project page with the agent column at its right edge.
 *
 * Mounted once above the project's routes, so the column and its conversation
 * stay as the page beside it changes. `available` is false where the agent
 * cannot write: a published version, or someone who may only view.
 */
const AgentColumnLayout = ({ available = true, children }) => {
  const column = useAgentColumn();
  useAgentColumnBackground({ available, ...column });

  return (
    <div className="flex items-start">
      <div className="min-w-0 flex-1">{children}</div>
      {available && column.open && (
        <Suspense fallback={null}>
          <AgentColumn onClose={column.toggle} />
        </Suspense>
      )}
    </div>
  );
};

export default AgentColumnLayout;
