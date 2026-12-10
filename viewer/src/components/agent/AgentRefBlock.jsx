import React from 'react';
import AgentObjectLink from '../AgentObjectLink';

/** A reference alone in its paragraph: the agent asked to show this object. */
export default function AgentRefBlock({ object, label }) {
  return (
    <div className="my-2" data-testid="agent-ref-block">
      <AgentObjectLink object={object} label={label} />
    </div>
  );
}
