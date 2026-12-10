import { createContext, useContext } from 'react';

/**
 * Which block references in a transcript become live cards. Supplied by the
 * page that shows the transcript; the default embeds nothing, so a host that
 * does not opt in shows pills.
 *
 *   embed(ref)  -> whether this kind of reference may be a card here
 *   maxLive     -> live cards per turn; later block references are pills
 *   exclude     -> objects never to embed, such as the view in the centre
 */
export const NO_EMBEDS = { embed: () => false, maxLive: 0, exclude: [] };

export const AgentEmbedContext = createContext(NO_EMBEDS);

export const refKey = ref => `${ref.type}:${ref.name}`;

/** The block references of one turn that may be cards, as a set of `type:name`. */
export function embeddable(refs, policy = NO_EMBEDS) {
  const excluded = new Set((policy.exclude || []).map(refKey));
  const allowed = new Set();
  for (const ref of refs || []) {
    if (allowed.size >= (policy.maxLive || 0)) break;
    if (!ref.block || excluded.has(refKey(ref)) || !policy.embed(ref)) continue;
    allowed.add(refKey(ref));
  }
  return allowed;
}

/** The cards one turn may show; set per turn by the transcript. */
export const TurnEmbedsContext = createContext(new Set());

export const useTurnEmbeds = () => useContext(TurnEmbedsContext);
export const useEmbedPolicy = () => useContext(AgentEmbedContext);
