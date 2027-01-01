import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import Home from './Home';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { futureFlags } from '../router-config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import useStore from '../stores/store';

jest.mock('../stores/store', () => ({
  __esModule: true,
  default: jest.fn(),
}));

// DeployModal drives its own auth/deploy fetch cycle when opened; stub it so
// Home's open/close wiring can be asserted without network side effects.
jest.mock('./deploy/DeployModal', () => ({ isOpen }) =>
  isOpen ? <div data-testid="deploy-modal-open" /> : null
);

const queryClient = new QueryClient();

const loadError = () => {
  return { message: 'Error Message' };
};

const buildRouter = () =>
  createMemoryRouter(
    [
      {
        path: '/',
        element: <Home />,
        loader: loadError,
        children: [
          { path: 'project', element: <div data-testid="project-route" /> },
          { path: 'workspace', element: <div data-testid="workspace-route" /> },
        ],
      },
      {
        path: '/onboarding',
        element: <div data-testid="onboarding-route">Onboarding here</div>,
      },
    ],
    {
      initialEntries: ['/'],
      initialIndex: 0,
      future: futureFlags,
    }
  );

const routerSettled = router =>
  new Promise(resolve => {
    if (router.state.initialized) return resolve();
    const unsubscribe = router.subscribe(state => {
      if (!state.initialized) return;
      unsubscribe();
      resolve();
    });
  });

// Waits for the loader inside act, so the slow first render of this
// tree happens before any waitFor or findBy starts its wall-clock timeout.
const renderWithStore = async storeState => {
  useStore.mockImplementation(cb =>
    cb({
      isNewProject: false,
      isOnboardingRequested: false,
      hasUncommittedChanges: false,
      checkCommitStatus: jest.fn(),
      openCommitModal: jest.fn(),
      ...storeState,
    })
  );

  const router = buildRouter();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} future={futureFlags} />
    </QueryClientProvider>
  );
  await act(() => routerSettled(router));
};

test('renders error message', async () => {
  await renderWithStore({ isNewProject: false, isOnboardingRequested: false });

  expect(screen.getByText('Error Message')).toBeInTheDocument();
});

test('redirects to /onboarding when isOnboardingRequested is true', async () => {
  await renderWithStore({ isNewProject: false, isOnboardingRequested: true });

  await waitFor(() => {
    expect(screen.getByTestId('onboarding-route')).toBeInTheDocument();
  });
});

test('does not redirect when isOnboardingRequested is false', async () => {
  await renderWithStore({ isNewProject: false, isOnboardingRequested: false });

  // Should NOT navigate to onboarding; View renders instead.
  await waitFor(() => {
    expect(screen.queryByTestId('onboarding-route')).not.toBeInTheDocument();
  });
});

test('opens View at the root route', async () => {
  await renderWithStore({});
  expect(await screen.findByTestId('project-route')).toBeInTheDocument();
  expect(screen.getByTestId('mode-view')).toHaveAttribute('aria-current', 'page');
});

test('shows a full-screen loading state while isNewProject is still unknown', async () => {
  await renderWithStore({ isNewProject: undefined });
  expect(await screen.findByRole('status')).toBeInTheDocument();
  // None of the home chrome renders yet.
  expect(screen.queryByTestId('project-route')).not.toBeInTheDocument();
});

test('probes capabilities then refreshes commit status when a project is active', async () => {
  const fetchCapabilities = jest.fn().mockResolvedValue(undefined);
  const checkCommitStatus = jest.fn().mockResolvedValue(undefined);
  await renderWithStore({
    project: { id: 'proj-1' },
    fetchCapabilities,
    checkCommitStatus,
  });

  await waitFor(() => expect(fetchCapabilities).toHaveBeenCalled());
  await waitFor(() => expect(checkCommitStatus).toHaveBeenCalled());
});

test('offers no Edit and no Agent when capabilities say not-a-draft', async () => {
  await renderWithStore({ capabilities: { is_draft: false } });
  expect(await screen.findByTestId('project-route')).toBeInTheDocument();
  expect(screen.queryByTestId('mode-switch')).not.toBeInTheDocument();
  expect(screen.queryByTestId('top-nav-agent')).not.toBeInTheDocument();
});

test('Edit opens the workspace on an editable draft', async () => {
  await renderWithStore({ capabilities: { is_draft: true } });
  fireEvent.click(await screen.findByRole('link', { name: 'Edit' }));
  expect(await screen.findByTestId('workspace-route')).toBeInTheDocument();
  expect(screen.getByTestId('mode-edit')).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'false');
});

test('the Agent button opens the column beside the page', async () => {
  const setAgentColumnOpen = jest.fn();
  await renderWithStore({ setAgentColumnOpen });
  fireEvent.click(await screen.findByRole('button', { name: 'Agent' }));
  expect(setAgentColumnOpen).toHaveBeenCalledWith(true);
});

test('Deploy button toggles the deploy modal open', async () => {
  // Deploy surfaces on a clean project (nothing to commit, ready to ship).
  await renderWithStore({ hasUncommittedChanges: false });
  expect(await screen.findByTitle('Deploy')).toBeInTheDocument();
  expect(screen.queryByTestId('deploy-modal-open')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTitle('Deploy'));
  expect(screen.getByTestId('deploy-modal-open')).toBeInTheDocument();
});

test('Commit button opens the commit modal and badges the pending count', async () => {
  const openCommitModal = jest.fn();
  await renderWithStore({ hasUncommittedChanges: true, pendingCount: 4, openCommitModal });
  expect(await screen.findByTitle('Commit changes')).toBeInTheDocument();
  expect(screen.getByTitle('Commit changes')).toHaveTextContent(/Commit\s*4/);
  fireEvent.click(screen.getByTitle('Commit changes'));
  expect(openCommitModal).toHaveBeenCalledTimes(1);
});

test('Discard all changes confirms first, then drops them', async () => {
  const discardChanges = jest.fn().mockResolvedValue({ success: true });
  await renderWithStore({ hasUncommittedChanges: true, pendingCount: 2, discardChanges });

  fireEvent.click(await screen.findByLabelText('Commit options'));
  fireEvent.click(screen.getByText('Discard all changes'));

  // Nothing is dropped on the strength of a menu click. Discard is the one
  // action here that destroys work, so the dialog is the gate.
  expect(discardChanges).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }));

  await waitFor(() => expect(discardChanges).toHaveBeenCalledTimes(1));
});

test('Cancelling the discard dialog keeps the changes', async () => {
  const discardChanges = jest.fn();
  await renderWithStore({ hasUncommittedChanges: true, pendingCount: 2, discardChanges });

  fireEvent.click(await screen.findByLabelText('Commit options'));
  fireEvent.click(screen.getByText('Discard all changes'));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Discard changes' })).not.toBeInTheDocument()
  );
  expect(discardChanges).not.toHaveBeenCalled();
});
