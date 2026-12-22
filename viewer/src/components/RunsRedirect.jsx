import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { viewerPath } from '../contexts/viewerBase';

/** `/runs` links are in sent messages and old tabs, so they keep their `?run=`. */
export default function RunsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`${viewerPath('/workspace/runs')}${search}`} replace />;
}
