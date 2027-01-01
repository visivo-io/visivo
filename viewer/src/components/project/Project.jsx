import React, { useMemo, useEffect, useRef } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import useStore from '../../stores/store';
import Dashboard from './Dashboard';
import ProjectViewFlipLayer from './ProjectViewFlipLayer';
import Loading from '../common/Loading';
import { Container } from '../styled/Container';
import { HiTemplate } from 'react-icons/hi';
import DashboardSection from '../project/DashboardSection';
import FilterBar from '../project/FilterBar';
import useProjectChangeListener from '../views/workspace/useProjectChangeListener';
import { DashboardThemeRoot } from '../../theme/DashboardThemeContext';
import ThemeModeToggle from '../../theme/ThemeModeToggle';

export const closeDashboardNames = (names, wanted, limit = 3) => {
  const target = (wanted || '').toLowerCase();
  if (!target) return [];
  return names
    .filter(name => {
      const candidate = name.toLowerCase();
      return candidate.includes(target) || target.includes(candidate);
    })
    .slice(0, limit);
};

/**
 * Project - Container component for the new project view
 * Fetches data from stores and passes to Dashboard
 * Reads dashboards from the store
 *
 * e2e-gap-review.md D7 ("VIS-1087's remaining half"): `/project` (this
 * component) and `/runs` (RunsView.jsx) render OUTSIDE the Workspace shell —
 * per `03-delivery-plan.md`'s "Resolved questions" §1, `/project` is
 * deliberately the separate "consumer surface" and stays that way. Before
 * this hook was mounted here, committing from any `/workspace/...` tab hard-
 * reloaded every OTHER open tab sitting on `/project` or `/runs` (they never
 * set `window.__VISIVO_SOFT_RELOAD__`, so the hard-reload listener treated
 * the commit-broadcast `reload` event as a real navigation and called
 * `window.location.reload()`), wiping any live client-side state
 * there. Mounting the SAME hook the Workspace already uses is a mechanical,
 * behavior-preserving fix: it only sets a window flag + refetches the shared
 * store's collections on a backend recompile — it does not change `/project`
 * itself, retire it, or fold it into the Workspace.
 */
function Project() {
  const { dashboardName } = useParams();
  const { pathname } = useLocation();

  // D7: soft-refresh on backend `project_changed` events instead of a hard
  // page reload — see the module docstring above.
  useProjectChangeListener();

  // Positioned root the View-mode flip layer (VIS-788 / I-1) measures + delegates
  // pointer events against, so its flip buttons land over the dashboard's slots.
  const viewRootRef = useRef(null);

  // Store access
  const project = useStore(state => state.project);
  const dashboards = useStore(state => state.dashboards);
  const dashboardsLoading = useStore(state => state.dashboardsLoading);
  const dashboardsProjectId = useStore(state => state.dashboardsProjectId);
  const fetchDashboards = useStore(state => state.fetchDashboards);

  // Filtering state from store
  const filteredDashboards = useStore(state => state.filteredDashboards);
  const dashboardsByLevel = useStore(state => state.dashboardsByLevel);
  const initializeDashboardView = useStore(state => state.initializeDashboardView);

  // Fetch dashboards on mount
  useEffect(() => {
    fetchDashboards();
  }, [fetchDashboards]);

  // Transform dashboards for navigation
  const dashboardsList = useMemo(() => {
    if (!dashboards) {
      return [];
    }
    return dashboards.map(dashboard => ({
      name: dashboard.name,
      description: dashboard.config?.description,
      tags: dashboard.config?.tags ?? [],
      level: dashboard.config?.level,
      type: dashboard.config?.type,
      href: dashboard.config?.href ?? null,
      path: '',
    }));
  }, [dashboards]);

  // The active dashboard's config — fed to the View-mode flip layer (VIS-788)
  // so it can resolve each slot's lineage subject without re-fetching.
  const activeDashboardConfig = useMemo(() => {
    if (!dashboardName || !Array.isArray(dashboards)) return null;
    const entry = dashboards.find(d => d.name === dashboardName);
    if (!entry) return null;
    return entry.config || entry;
  }, [dashboards, dashboardName]);

  // Both servers answer the whole-project read with the same envelope, so
  // there is one shape to read defaults out of.
  const projectDefaults = project?.config?.defaults;

  // Initialize dashboard filtering system when dashboards load
  useEffect(() => {
    if (dashboardsList.length > 0) {
      initializeDashboardView(
        dashboardsList,
        dashboardName,
        projectDefaults
      );
    }
  }, [dashboardsList, dashboardName, projectDefaults, initializeDashboardView]);

  // Only for a first load: a refetch keeps the open dashboard, its inputs and
  // its scroll position on screen.
  if (dashboardsLoading && dashboardsProjectId !== project?.id) {
    return <Loading />;
  }

  // No project
  if (!project) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-500">No project loaded</div>
      </div>
    );
  }

  // No dashboards
  if (!dashboards || dashboards.length === 0) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-400">No dashboards found</div>
      </div>
    );
  }

  if (dashboardName && !dashboards.some(d => d.name === dashboardName)) {
    const marker = `/${encodeURIComponent(dashboardName)}`;
    const markerAt = pathname.indexOf(marker);
    const listPath = markerAt > 0 ? pathname.slice(0, markerAt) : '/';
    const suggestions = closeDashboardNames(
      dashboards.map(d => d.name),
      dashboardName
    );
    return (
      <Container className="min-h-screen">
        <div
          className="max-w-xl w-full mx-auto mt-16 px-4 text-center"
          data-testid="dashboard-not-found"
        >
          <HiTemplate className="mx-auto h-10 w-10 text-gray-400" />
          <h1 className="mt-2 text-lg font-medium text-gray-900 break-words">
            No dashboard named {dashboardName}
          </h1>
          {suggestions.length > 0 && (
            <p className="mt-2 text-sm text-gray-600">
              Did you mean{' '}
              {suggestions.map((name, index) => (
                <React.Fragment key={name}>
                  {index > 0 && ', '}
                  <Link
                    className="text-primary-600 underline"
                    to={`${listPath === '/' ? '' : listPath}/${encodeURIComponent(name)}`}
                  >
                    {name}
                  </Link>
                </React.Fragment>
              ))}
              ?
            </p>
          )}
          <Link className="mt-4 inline-block text-sm text-primary-600 underline" to={listPath}>
            Back to the dashboard list
          </Link>
        </div>
      </Container>
    );
  }

  // Render dashboard list when no specific dashboard is selected
  if (!dashboardName) {
    return (
      <Container className="min-h-screen">
        <div className="max-w-[2000px] w-full mx-auto pt-1 px-4 sm:px-6 h-full">
          <FilterBar />

          <div className="flex-1 w-full">
            {Object.entries(dashboardsByLevel).map(([level, dashboards]) => (
              <DashboardSection
                key={level}
                title={level}
                dashboards={dashboards}
                projectId={project.id}
                hasLevels={Object.keys(dashboardsByLevel).length > 1}
                projectDefaults={projectDefaults}
              />
            ))}

            {filteredDashboards.length === 0 && (
              <div className="w-full text-center py-8 bg-white rounded-lg shadow-2xs border border-gray-200">
                <HiTemplate className="mx-auto h-10 w-10 text-gray-400" />
                <h3 className="mt-2 text-sm font-medium text-gray-900">No dashboards found</h3>
                <p className="mt-1 text-sm text-gray-500">
                  No dashboards match your search criteria.
                </p>
              </div>
            )}
          </div>
        </div>
      </Container>
    );
  }

  // Render specific dashboard. Wrapped in a positioned root so the View-mode
  // flip layer (VIS-788 / I-1) can mount as a sibling over the render-only
  // <Dashboard> and place its kebab menus / lineage cards over each slot. The
  // kebab (⋮) owns Copy link, so the items no longer render a built-in share
  // button — no context provider is needed.
  return (
    <DashboardThemeRoot className="flex grow flex-col min-h-screen">
      <div className="flex justify-end px-6 pt-3 pb-1">
        <ThemeModeToggle />
      </div>
      <div ref={viewRootRef} data-testid="project-view-root" className="relative flex grow flex-col">
        <Dashboard
          projectId={project.id}
          dashboardName={dashboardName}
        />
        <ProjectViewFlipLayer rootRef={viewRootRef} dashboardConfig={activeDashboardConfig} />
      </div>
    </DashboardThemeRoot>
  );
}

export default Project;
