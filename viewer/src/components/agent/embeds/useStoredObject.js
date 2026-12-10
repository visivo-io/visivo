import { useEffect, useMemo, useRef, useState } from 'react';
import useStore from '../../../stores/store';

const COLLECTIONS = {
  chart: ['charts', 'fetchCharts'],
  table: ['tables', 'fetchTables'],
  insight: ['insights', 'fetchInsights'],
  model: ['models', 'fetchModels'],
  dashboard: ['dashboards', 'fetchDashboards'],
};

/**
 * An object from the project's store by name. A name the loaded list lacks is
 * refetched once before it counts as missing: the agent may have just made it.
 * Returns `{ record, missing }`; both are falsy while it is still looking.
 */
export default function useStoredObject(type, name) {
  const [key, fetchKey] = COLLECTIONS[type];
  const list = useStore(state => state[key]);
  const fetchList = useStore(state => state[fetchKey]);
  const [refetched, setRefetched] = useState(false);
  const started = useRef(false);

  const record = useMemo(
    () => (Array.isArray(list) ? list.find(item => item.name === name) || null : null),
    [list, name]
  );

  useEffect(() => {
    if (record || started.current || typeof fetchList !== 'function') return;
    started.current = true;
    Promise.resolve(fetchList()).finally(() => setRefetched(true));
  }, [record, fetchList]);

  return { record, missing: !record && refetched };
}
