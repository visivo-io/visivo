import { useEffect } from 'react';
import useStore from '../stores/store';

/** Load every object list that lineage and the workspace library read. */
export default function useLoadProjectObjects() {
  const fetchSources = useStore(s => s.fetchSources);
  const fetchModels = useStore(s => s.fetchModels);
  const fetchDimensions = useStore(s => s.fetchDimensions);
  const fetchMetrics = useStore(s => s.fetchMetrics);
  const fetchRelations = useStore(s => s.fetchRelations);
  const fetchInsights = useStore(s => s.fetchInsights);
  const fetchInputs = useStore(s => s.fetchInputs);
  const fetchMarkdowns = useStore(s => s.fetchMarkdowns);
  const fetchCharts = useStore(s => s.fetchCharts);
  const fetchTables = useStore(s => s.fetchTables);
  const fetchDashboards = useStore(s => s.fetchDashboards);

  useEffect(() => {
    Promise.all(
      [
        fetchSources,
        fetchModels,
        fetchDimensions,
        fetchMetrics,
        fetchRelations,
        fetchInsights,
        fetchInputs,
        fetchMarkdowns,
        fetchCharts,
        fetchTables,
        fetchDashboards,
      ].map(fetch => fetch?.())
    ).catch(() => {});
  }, [
    fetchSources,
    fetchModels,
    fetchDimensions,
    fetchMetrics,
    fetchRelations,
    fetchInsights,
    fetchInputs,
    fetchMarkdowns,
    fetchCharts,
    fetchTables,
    fetchDashboards,
  ]);
}
