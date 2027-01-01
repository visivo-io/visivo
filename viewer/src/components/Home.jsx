import { Outlet, useLocation, Navigate } from 'react-router-dom';
import ProjectHistory from './project/ProjectHistory';
import { useLoaderData } from 'react-router-dom';
import Error from './styled/Error';
import TopNav from './common/TopNav';
import useStore from '../stores/store';
import Loading from './common/Loading';
import DeployModal from './deploy/DeployModal';
import CommitModal from './commit/CommitModal';
import BranchingControls from './common/BranchingControls';
import { useConfirm } from './common/ConfirmDialog';
import OnboardingChecklist from './onboarding/OnboardingChecklist';
import OnboardingCoach from './onboarding/OnboardingCoach';
import ProjectVisitTracker from './onboarding/ProjectVisitTracker';
import { hasCompletedOnboarding } from './onboarding/onboardingState';
import { useRunPolling } from '../hooks/useRunPolling';
import { useState, useEffect } from 'react';
import useAuthorization from '../hooks/useAuthorization';
import AgentColumnLayout from './agent/AgentColumnLayout';
import { useAgentColumn } from './agent/useAgentColumn';

const Home = () => {
  const error = useLoaderData();
  const location = useLocation();
  const isRoot = location.pathname === '/';
  const agentColumn = useAgentColumn();
  const isProject = location.pathname.startsWith('/project');
  const [isDeployOpen, setIsDeployOpen] = useState(false);
  // One idea of "authorized", shared with the Agent tab and the deploy modal.
  const {
    authorized,
    host: authorizationHost,
    working: authorizing,
    authorize,
  } = useAuthorization();

  const isNewProject = useStore(state => state.isNewProject);
  const isOnboardingRequested = useStore(state => state.isOnboardingRequested);
  const hasUncommittedChanges = useStore(state => state.hasUncommittedChanges);
  const pendingCount = useStore(state => state.pendingCount);
  const checkCommitStatus = useStore(state => state.checkCommitStatus);
  const openCommitModal = useStore(state => state.openCommitModal);
  const discardChanges = useStore(state => state.discardChanges);
  const { confirm, ConfirmDialog } = useConfirm();
  // The capabilities endpoint drives the Edit/Branch entry and the viewer's
  // tool gating. Both servers answer it (Flask local + Django cloud), so the
  // viewer needs no local-vs-cloud branching.
  const projectId = useStore(state => state.project?.id);
  const capabilities = useStore(state => state.capabilities);
  const fetchCapabilities = useStore(state => state.fetchCapabilities);

  // Poll run status so on-save runs refresh rendered data (runDataVersion) and
  // the toolbar run indicator updates. Self-gates on project.status === 'draft'
  // (local serve reports it; published projects stay off). Mounted here at the
  // shell so it's active across every project sub-view.
  useRunPolling();

  // Check commit status on mount
  useEffect(() => {
    checkCommitStatus();
  }, [checkCommitStatus]);

  // Probe capabilities whenever the active project changes, then refresh the
  // commit badge — both come from the project's endpoints (Flask + Django).
  useEffect(() => {
    if (!projectId) return;
    (async () => {
      await fetchCapabilities();
      await checkCommitStatus();
    })();
  }, [projectId, fetchCapabilities, checkCommitStatus]);

  const viewOnly = Boolean(capabilities) && !capabilities.is_draft;
  // The agent guides onboarding itself, so the checklist would compete.
  const agentShown = agentColumn.onAgentPage || (agentColumn.open && !viewOnly);
  const viewOnlyBar = viewOnly
    ? { modes: [{ id: 'view', label: 'View', to: '/project' }], activeMode: 'view', agent: null }
    : {};

  if (isNewProject === undefined) {
    return (
      <div className="flex items-center justify-center h-screen w-screen">
        <Loading />
      </div>
    );
  }

  if ((isNewProject || isOnboardingRequested) && isRoot && !hasCompletedOnboarding())
    return <Navigate to="/onboarding" replace />;

  const onDeployClick = () => {
    setIsDeployOpen(!isDeployOpen);
  };

  const onCommitClick = () => {
    openCommitModal();
  };

  const onDiscardAll = async () => {
    const ok = await confirm({
      title: 'Discard all changes?',
      body:
        'Every uncommitted change is dropped and the project goes back to what is ' +
        'in your YAML files. This cannot be undone.',
      confirmLabel: 'Discard changes',
      danger: true,
    });
    if (ok) await discardChanges();
  };

  return (
    <div className="visivo-home min-h-screen bg-gray-50">
      <TopNav
        onDeployClick={onDeployClick}
        onCommitClick={onCommitClick}
        onDiscardAll={onDiscardAll}
        hasUncommittedChanges={hasUncommittedChanges}
        commitCount={pendingCount}
        agent={agentColumn.button}
        {...viewOnlyBar}
        branchControls={<BranchingControls />}
        // The menu's first item is either "Open Cloud Account" or "Authorize",
        // and the second runs the device flow from here rather than sending
        // someone to a web page that cannot authorize this machine.
        authorization={{
          authorized,
          host: authorizationHost,
          authorizing,
          onAuthorize: authorize,
        }}
      />
      <DeployModal isOpen={isDeployOpen} setIsOpen={setIsDeployOpen} />
      <CommitModal />
      {ConfirmDialog}
      <AgentColumnLayout available={!viewOnly}>
        {isProject && (
          <div className="flex flex-row justify-end items-center whitespace-nowrap py-1">
            <ProjectHistory />
          </div>
        )}
        {error && error.message && <Error>{error.message}</Error>}
        {isRoot ? <Navigate to="/project" replace /> : <Outlet />}
      </AgentColumnLayout>
      {!agentShown && <OnboardingChecklist />}
      {!agentShown && <OnboardingCoach />}
      <ProjectVisitTracker />
    </div>
  );
};

export default Home;
