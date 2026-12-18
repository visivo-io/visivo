import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { futureFlags } from '../router-config';
import DistLineage, { distLineageHref } from './DistLineage';

jest.mock('../hooks/useLoadProjectObjects', () => jest.fn());

const lineageProps = {};
jest.mock('./views/lineage/Lineage', () => {
  const MockLineage = props => {
    Object.assign(lineageProps, props);
    return (
      <div>
        <button onClick={() => props.onNodeSelect({ type: 'dashboard', name: 'Sales Overview' })}>
          dashboard node
        </button>
        <button onClick={() => props.onNodeSelect({ type: 'model', name: 'orders' })}>
          model node
        </button>
      </div>
    );
  };
  return { __esModule: true, default: MockLineage };
});

const renderAt = path =>
  render(
    <MemoryRouter initialEntries={[path]} future={futureFlags}>
      <Routes>
        <Route path="/-/lineage" element={<DistLineage />} />
        <Route path="/:dashboardName" element={<div data-testid="dashboard-page" />} />
      </Routes>
    </MemoryRouter>
  );

describe('DistLineage', () => {
  it('renders lineage read-only', () => {
    renderAt('/-/lineage');

    expect(lineageProps.readOnly).toBe(true);
  });

  it('shows the whole project without a selector', () => {
    renderAt('/-/lineage');

    expect(lineageProps.scopeSelector).toBe('*');
  });

  it('scopes to the selector in the URL', () => {
    renderAt(distLineageHref({ type: 'chart', name: 'revenue chart' }));

    expect(lineageProps.scopeSelector).toBe('+revenue chart+');
  });

  it('opens a dashboard when its node is clicked', () => {
    renderAt('/-/lineage');

    fireEvent.click(screen.getByText('dashboard node'));

    expect(screen.getByTestId('dashboard-page')).toBeInTheDocument();
  });

  it('stays on the lineage page for any other node', () => {
    renderAt('/-/lineage');

    fireEvent.click(screen.getByText('model node'));

    expect(screen.getByTestId('dist-lineage')).toBeInTheDocument();
  });
});
