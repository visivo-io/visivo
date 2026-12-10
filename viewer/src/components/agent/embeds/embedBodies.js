import { lazy } from 'react';

/** The body of a card for each kind of reference. A kind with none stays a pill. */
export const EMBED_BODIES = {
  run: { Body: lazy(() => import('./RunCardBody')), height: 40 },
};
