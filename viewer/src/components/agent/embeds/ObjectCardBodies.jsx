import React, { useEffect, useMemo, useState } from 'react';
import useStore from '../../../stores/store';
import ChartPreview from '../../views/workspace/ChartPreview';
import TablePreview from '../../views/workspace/TablePreview';
import InsightPreview from '../../views/workspace/InsightPreview';
import ModelPreview from '../../views/workspace/ModelPreview';
import { fetchDashboard } from '../../../api/dashboard';
import { parseRefValue } from '../../../utils/refString';
import useStoredObject from './useStoredObject';

function useMissing(missing, onMissing) {
  useEffect(() => {
    if (missing) onMissing();
  }, [missing, onMissing]);
}

// Plotly cannot fit the default 40/80px margins, a title and a colorbar into a
// card-sized plot; a geo chart throws "axis scaling" and draws nothing.
export const CARD_CHART_LAYOUT = { margin: { t: 32, r: 8, b: 8, l: 8 } };

/** One of the workspace previews, in a box of the card's height. */
function Preview({ Component, object, height, onMissing, testId, componentProps = null }) {
  const projectId = useStore(state => state.project?.id);
  const { record, missing } = useStoredObject(object.type, object.name);
  useMissing(missing, onMissing);
  if (!record) {
    return <div className="animate-pulse bg-gray-50" style={{ height }} data-testid="agent-embed-skeleton" />;
  }
  return (
    <div className="flex overflow-hidden" style={{ height }} data-testid={testId}>
      <Component
        activeObject={{ name: object.name }}
        record={record}
        projectId={projectId}
        {...componentProps}
      />
    </div>
  );
}

const CHART_CARD_PROPS = { layoutOverrides: CARD_CHART_LAYOUT };

export const ChartCardBody = props => (
  <Preview
    {...props}
    Component={ChartPreview}
    testId="agent-embed-chart-body"
    componentProps={CHART_CARD_PROPS}
  />
);
export const TableCardBody = props => (
  <Preview {...props} Component={TablePreview} testId="agent-embed-table-body" />
);
export const InsightCardBody = props => (
  <Preview {...props} Component={InsightPreview} testId="agent-embed-insight-body" />
);
export const ModelCardBody = props => (
  <Preview {...props} Component={ModelPreview} testId="agent-embed-model-body" />
);

/** The names of what a dashboard holds, row by row. */
function itemNames(config) {
  const names = [];
  for (const row of config?.rows || []) {
    for (const item of row?.items || []) {
      for (const key of ['chart', 'table', 'markdown', 'input']) {
        const value = item?.[key];
        if (!value) continue;
        names.push(typeof value === 'string' ? parseRefValue(value) : value.name);
      }
    }
  }
  return names.filter(Boolean);
}

/** A dashboard's picture when it has one, else what it holds. */
export function DashboardCardBody({ object, height, onMissing }) {
  const projectId = useStore(state => state.project?.id);
  const { record, missing } = useStoredObject('dashboard', object.name);
  const [thumbnail, setThumbnail] = useState(undefined);
  useMissing(missing, onMissing);

  useEffect(() => {
    let live = true;
    fetchDashboard(projectId, object.name)
      .then(data => live && setThumbnail(data?.signed_thumbnail_file_url || null))
      .catch(() => live && setThumbnail(null));
    return () => {
      live = false;
    };
  }, [projectId, object.name]);

  const names = useMemo(() => itemNames(record?.config || record), [record]);

  if (thumbnail) {
    return (
      <img
        src={thumbnail}
        alt={`The ${object.name} dashboard`}
        className="block w-full object-cover object-top"
        style={{ maxHeight: height }}
        onError={() => setThumbnail(null)}
      />
    );
  }
  if (thumbnail === undefined || !record) {
    return <div className="animate-pulse bg-gray-50" style={{ height }} data-testid="agent-embed-skeleton" />;
  }
  return (
    <ul className="flex flex-wrap gap-1.5 px-3 py-2 text-xs text-gray-600" data-testid="agent-embed-dashboard-items">
      {names.length ? (
        names.map((name, index) => (
          <li key={`${name}-${index}`} className="rounded bg-gray-100 px-2 py-0.5">
            {name}
          </li>
        ))
      ) : (
        <li>This dashboard has nothing on it yet.</li>
      )}
    </ul>
  );
}
