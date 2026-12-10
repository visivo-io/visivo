import { lazy } from 'react';
import { VIZ_HEIGHT } from './EmbedCard';

const bodies = () => import('./ObjectCardBodies');
const named = name => lazy(() => bodies().then(module => ({ default: module[name] })));

/** The body of a card for each kind of reference. A kind with none stays a pill. */
export const EMBED_BODIES = {
  run: { Body: lazy(() => import('./RunCardBody')), height: 36, bare: true },
  chart: { Body: named('ChartCardBody'), height: VIZ_HEIGHT },
  insight: { Body: named('InsightCardBody'), height: VIZ_HEIGHT },
  table: { Body: named('TableCardBody'), height: 300 },
  model: { Body: named('ModelCardBody'), height: 300 },
  dashboard: { Body: named('DashboardCardBody'), height: 220 },
};
