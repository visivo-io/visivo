import React from 'react';
import AgentObjectLink from '../AgentObjectLink';
import EmbedCard from './embeds/EmbedCard';
import { EMBED_BODIES } from './embeds/embedBodies';
import { refKey, useTurnEmbeds } from './embeds/AgentEmbedContext';

/**
 * A reference alone in its paragraph: the agent asked to show this object. It
 * is a card where the page allows one for this turn, and a pill elsewhere.
 */
export default function AgentRefBlock({ object, label }) {
  const allowed = useTurnEmbeds();
  const body = EMBED_BODIES[object.type];
  if (body && allowed.has(refKey(object))) {
    return <EmbedCard object={object} label={label} Body={body.Body} height={body.height} />;
  }
  return (
    <div className="my-2" data-testid="agent-ref-block">
      <AgentObjectLink object={object} label={label} />
    </div>
  );
}
