import { Link, Outlet } from 'react-router-dom';
import Breadcrumbs from './common/Breadcrumbs';
import { useLoaderData } from 'react-router-dom';
import Error from './styled/Error';
import ProjectHistory from './project/ProjectHistory';
import { DIST_LINEAGE_PATH } from './DistLineage';

const DistHome = () => {
  const error = useLoaderData();

  return (
    <div className="visivo-dist-home min-h-screen bg-gray-50">
      <div className={'mx-4'}>
        <div className="flex flex-row justify-between items-center whitespace-nowrap py-4">
          <Breadcrumbs />
          <div className="flex items-center gap-4">
            <Link
              to={DIST_LINEAGE_PATH}
              data-testid="dist-lineage-link"
              className="text-sm font-medium text-gray-700 hover:text-gray-900"
            >
              Lineage
            </Link>
            <ProjectHistory />
          </div>
        </div>
        {error && error.message && <Error>{error.message}</Error>}
        <Outlet />
      </div>
    </div>
  );
};

export default DistHome;
