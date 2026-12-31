import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import RunsRedirect from './RunsRedirect';
import { setViewerBase } from '../contexts/viewerBase';
import { futureFlags } from '../router-config';

const Where = () => {
  const { pathname, search } = useLocation();
  return <p>{`${pathname}${search}`}</p>;
};

const open = (entry, path) =>
  render(
    <MemoryRouter initialEntries={[entry]} future={futureFlags}>
      <Routes>
        <Route path={path} element={<RunsRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

describe('RunsRedirect', () => {
  afterEach(() => setViewerBase(''));

  it('keeps the linked run', () => {
    open('/runs?run=r2', '/runs');
    expect(screen.getByText('/workspace/runs?run=r2')).toBeInTheDocument();
  });

  it('stays inside the host mount', () => {
    setViewerBase('/acme/main/dash');
    open('/acme/main/dash/runs?run=r2', '/acme/main/dash/runs');
    expect(screen.getByText('/acme/main/dash/workspace/runs?run=r2')).toBeInTheDocument();
  });
});
