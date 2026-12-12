/* eslint-disable no-template-curly-in-string -- test fixtures use literal Visivo `${ref(...)}` strings */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import useStore from '../../../stores/store';
import { fetchDashboard } from '../../../api/dashboard';
import {
  CARD_CHART_LAYOUT,
  ChartCardBody,
  DashboardCardBody,
  TableCardBody,
} from './ObjectCardBodies';

jest.mock('../../views/workspace/ChartPreview', () => ({ activeObject, layoutOverrides }) => (
  <div>
    chart preview of {activeObject.name}
    <span data-testid="chart-layout-overrides">{JSON.stringify(layoutOverrides)}</span>
  </div>
));
jest.mock('../../views/workspace/TablePreview', () => ({ activeObject }) => (
  <div>table preview of {activeObject.name}</div>
));
jest.mock('../../views/workspace/InsightPreview', () => () => null);
jest.mock('../../views/workspace/ModelPreview', () => () => null);
jest.mock('../../../api/dashboard', () => ({ fetchDashboard: jest.fn() }));

const props = (type, name, onMissing = jest.fn()) => ({
  object: { type, name },
  height: 180,
  onMissing,
});

beforeEach(() => {
  useStore.setState({
    project: { id: 'p1' },
    charts: [{ name: 'revenue_chart', config: {} }],
    fetchCharts: jest.fn(async () => {}),
    tables: [],
    fetchTables: jest.fn(async () => useStore.setState({ tables: [{ name: 'new_table' }] })),
    dashboards: [
      {
        name: 'Sales',
        config: {
          rows: [{ items: [{ chart: '${ref(revenue_chart)}' }, { table: { name: 'orders' } }] }],
        },
      },
    ],
    fetchDashboards: jest.fn(async () => {}),
  });
});

describe('a chart card', () => {
  it('shows the workspace preview of the chart', () => {
    render(<ChartCardBody {...props('chart', 'revenue_chart')} />);

    expect(screen.getByText('chart preview of revenue_chart')).toBeInTheDocument();
    expect(useStore.getState().fetchCharts).not.toHaveBeenCalled();
  });

  it('draws the chart with compact margins that fit the card', () => {
    render(<ChartCardBody {...props('chart', 'revenue_chart')} />);

    expect(JSON.parse(screen.getByTestId('chart-layout-overrides').textContent)).toEqual(
      CARD_CHART_LAYOUT
    );
    expect(CARD_CHART_LAYOUT.margin.b).toBeLessThan(80);
  });

  it('asks again for a chart the loaded list lacks, then reports it missing', async () => {
    const onMissing = jest.fn();
    render(<ChartCardBody {...props('chart', 'gone_chart', onMissing)} />);

    expect(screen.getByTestId('agent-embed-skeleton')).toBeInTheDocument();
    await waitFor(() => expect(onMissing).toHaveBeenCalled());
    expect(useStore.getState().fetchCharts).toHaveBeenCalledTimes(1);
  });
});

describe('a table card', () => {
  it('finds a table the agent just made once the list is fetched again', async () => {
    const onMissing = jest.fn();
    render(<TableCardBody {...props('table', 'new_table', onMissing)} />);

    expect(await screen.findByText('table preview of new_table')).toBeInTheDocument();
    expect(onMissing).not.toHaveBeenCalled();
  });
});

describe('a dashboard card', () => {
  it('shows the dashboard picture when it has one', async () => {
    fetchDashboard.mockResolvedValue({ signed_thumbnail_file_url: 'https://img/sales.png' });

    render(<DashboardCardBody {...props('dashboard', 'Sales')} />);

    expect(await screen.findByRole('img', { name: 'The Sales dashboard' })).toHaveAttribute(
      'src',
      'https://img/sales.png'
    );
    expect(fetchDashboard).toHaveBeenCalledWith('p1', 'Sales');
  });

  it('lists what it holds when it has no picture', async () => {
    fetchDashboard.mockResolvedValue({});

    render(<DashboardCardBody {...props('dashboard', 'Sales')} />);

    const items = await screen.findByTestId('agent-embed-dashboard-items');
    expect(items).toHaveTextContent('revenue_chart');
    expect(items).toHaveTextContent('orders');
  });

  it('lists what it holds when the picture cannot be fetched', async () => {
    fetchDashboard.mockRejectedValue(new Error('404'));

    render(<DashboardCardBody {...props('dashboard', 'Sales')} />);

    expect(await screen.findByTestId('agent-embed-dashboard-items')).toBeInTheDocument();
  });
});
