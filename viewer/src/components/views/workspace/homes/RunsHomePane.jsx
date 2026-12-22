import React from 'react';
import SubBar from '../SubBar';
import RunsView from '../../../RunsView';
import { getTypeIcon, getTypeColors } from '../../common/objectTypeConfigs';

const RunsIcon = getTypeIcon('runs');
const RUNS_COLORS = getTypeColors('runs');

const RunsHomePane = () => (
  <section
    data-testid="workspace-middle-runs"
    className="flex h-full w-full min-h-0 flex-col bg-gray-50"
  >
    <SubBar
      testId="workspace-subbar-runs"
      left={
        <div className="flex items-center gap-2 text-[12px]">
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded ${RUNS_COLORS.bg} ${RUNS_COLORS.text}`}
          >
            <RunsIcon style={{ fontSize: 13 }} />
          </span>
          <span className="font-semibold text-gray-900">Runs</span>
        </div>
      }
    />
    <div className="min-h-0 flex-1 overflow-auto">
      <RunsView />
    </div>
  </section>
);

export default RunsHomePane;
