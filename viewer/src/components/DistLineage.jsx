import React, { useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Lineage from './views/lineage/Lineage';
import useLoadProjectObjects from '../hooks/useLoadProjectObjects';

export const DIST_LINEAGE_PATH = '/-/lineage';

export const distLineageHref = subject =>
  subject?.name
    ? `${DIST_LINEAGE_PATH}?selector=${encodeURIComponent(`+${subject.name}+`)}`
    : DIST_LINEAGE_PATH;

const DistLineage = () => {
  useLoadProjectObjects();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const selector = searchParams.get('selector') || '*';

  const handleNodeSelect = useCallback(
    ({ type, name }) => {
      if (type === 'dashboard') navigate(`/${encodeURIComponent(name)}`);
    },
    [navigate]
  );

  return (
    <div data-testid="dist-lineage" className="-mx-4 h-[calc(100vh-5rem)]">
      <Lineage readOnly scopeSelector={selector} onNodeSelect={handleNodeSelect} />
    </div>
  );
};

export default DistLineage;
