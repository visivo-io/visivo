import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';
import RunsView from './RunsView';
import { cancelRun } from '../api/runs';
import useStore from '../stores/store';
import { subscribe } from '../events/eventSource';

// Shared so a test can assert what the runs subscription wrote into the cache.
const mockQueryClient = { invalidateQueries: jest.fn(), setQueryData: jest.fn() };

// Control the runs the view renders; the real store provides the project id.
jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query');
  return {
    ...actual,
    useQuery: jest.fn(),
    // The cancel button's mutation: run mutationFn immediately so a click is
    // observable without a real QueryClient.
    useMutation: jest.fn(({ mutationFn }) => ({
      mutate: (...args) => mutationFn(...args),
      isPending: false,
      isError: false,
    })),
    useQueryClient: () => mockQueryClient,
  };
});
jest.mock('../api/runs', () => ({
  fetchRuns: jest.fn(),
  fetchRunLog: jest.fn(),
  cancelRun: jest.fn(),
}));

// D7 (e2e-gap-review.md): RunsView now mounts the same H-2 project-change
// socket listener the Workspace uses (useProjectChangeListener) — stub the
// socket client so jsdom never attempts a real polling connection (mirrors
// Workspace.test.jsx's identical stub).
jest.mock('socket.io-client', () => ({
  io: jest.fn(() => ({ on: jest.fn(), off: jest.fn(), close: jest.fn() })),
}));

// The list keeps itself current through the event-source seam (VIS-1345).
jest.mock('../events/eventSource', () => ({
  subscribe: jest.fn(() => jest.fn()),
  canDeliver: jest.fn(() => true),
}));

// RunsView and the expanded RunDetail each call useQuery; dispatch on the key so
// the runs list and a run's log can be controlled independently.
const mockQueries = ({ runs, log }) =>
  useQuery.mockImplementation(({ queryKey }) =>
    queryKey[0] === 'runLog'
      ? { data: log, isLoading: false, error: null }
      : { data: runs, isLoading: false, error: null }
  );

const run = over => ({
  id: 'r1',
  state: 'running',
  dag_filter: '',
  created_at: '2026-06-24T00:00:00Z',
  ...over,
});

const logQueryOpts = () => useQuery.mock.calls.find(([opts]) => opts.queryKey[0] === 'runLog')?.[0];

const diagnosticsErrorJson = {
  phase: 'run',
  diagnostics: [
    {
      severity: 'error',
      phase: 'run',
      code: 'query_execution_failed',
      message: 'no such table: orders',
      object: { type: 'model', name: 'orders' },
      hint: 'Check the model SQL, then run again.',
      related: [],
    },
    {
      severity: 'error',
      phase: 'run',
      code: 'dependency_failed',
      message: "Skipped insight 'revenue' because its dependency 'orders' failed.",
      object: { type: 'insight', name: 'revenue' },
      related: [],
    },
  ],
};


beforeEach(() => {
  useQuery.mockReset();
  mockQueryClient.invalidateQueries.mockClear();
  useStore.setState({ project: { id: 'p1' } });
});

describe('RunsView scope column', () => {
  test('a queued run not yet picked up shows — (not "all")', () => {
    mockQueries({ runs: [run({ state: 'queued', dag_filter: '' })] });
    render(<RunsView />);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('all')).not.toBeInTheDocument();
  });

  test('a started run with no filter shows "all" (a real full rebuild)', () => {
    mockQueries({ runs: [run({ state: 'running', dag_filter: '' })] });
    render(<RunsView />);
    expect(screen.getByText('all')).toBeInTheDocument();
  });

  test('a scoped run shows its dag_filter', () => {
    mockQueries({ runs: [run({ state: 'running', dag_filter: '+db+' })] });
    render(<RunsView />);
    expect(screen.getByText('+db+')).toBeInTheDocument();
  });
});

// 6c-T2 (shell-ia — "Runs view: dark-on-dark text on a shell-less page").
// The view no longer depends on an ancestor for a readable background —
// every entry point (loading / error / loaded) sets its own explicit light
// surface, and destructive states use the shared `highlight` token.
describe('RunsView is self-contained (6c-T2 dark-on-dark hardening)', () => {
  test('the loading state sets its own light background', () => {
    useQuery.mockImplementation(() => ({ data: undefined, isLoading: true, error: null }));
    render(<RunsView />);
    const loading = screen.getByTestId('runs-view-loading');
    expect(loading.className).toContain('bg-gray-50');
  });

  test('the error state sets its own light background and uses the highlight token, not a hand-rolled red', () => {
    useQuery.mockImplementation(() => ({
      data: undefined,
      isLoading: false,
      error: new Error('nope'),
    }));
    render(<RunsView />);
    const errorState = screen.getByTestId('runs-view-error');
    expect(errorState.className).toContain('bg-gray-50');
    expect(errorState.className).toContain('text-highlight');
    expect(errorState.className).not.toContain('text-red');
  });

  test('the loaded state sets its own light background', () => {
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.getByTestId('runs-view').className).toContain('bg-gray-50');
  });

  test("a failed run's badge and error label use the highlight token, not a hand-rolled red", () => {
    mockQueries({
      runs: [run({ state: 'failed', error_json: { phase: 'run' } })],
      log: { state: 'failed', logs: 'boom', error_json: { phase: 'run' } },
    });
    render(<RunsView />);
    expect(screen.getByText('failed').className).toContain('highlight');
    expect(screen.getByText('failed').className).not.toContain('red');
    expect(screen.getByText('error').className).toContain('text-highlight');

    fireEvent.click(screen.getByRole('button', { name: /failed/i }));
    expect(screen.getByText(/Error — run/).className).toContain('text-highlight');
  });
});

describe('RunsView — RunDetail diagnostics', () => {
  test('a diagnostics-carrying failure renders one entry per failed job, with object and hint', () => {
    mockQueries({
      runs: [run({ state: 'failed', error_json: diagnosticsErrorJson })],
      log: { state: 'failed', logs: 'boom', error_json: diagnosticsErrorJson },
    });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /failed/i }));

    const list = screen.getByTestId('run-detail-diagnostics');
    expect(list).toHaveTextContent("model 'orders' — no such table: orders");
    expect(list).toHaveTextContent('Check the model SQL, then run again.');
    expect(list).toHaveTextContent(
      "insight 'revenue' — Skipped insight 'revenue' because its dependency 'orders' failed."
    );
  });

  test('a legacy payload without diagnostics renders no diagnostics list', () => {
    mockQueries({
      runs: [run({ state: 'failed', error_json: { phase: 'run' } })],
      log: { state: 'failed', logs: 'boom', error_json: { phase: 'run' } },
    });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /failed/i }));

    expect(screen.queryByTestId('run-detail-diagnostics')).not.toBeInTheDocument();
  });
});

describe('RunsView — RunDetail meta + console-text fallback chain', () => {
  test('a queued run with no dag_filter shows "not set yet" in its OWN detail meta row (distinct from the list Scope column)', () => {
    mockQueries({ runs: [run({ state: 'queued', dag_filter: '' })] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /queued/i }));
    expect(screen.getByText('not set yet')).toBeInTheDocument();
  });

  test('a terminal run with no dag_filter shows "all (full rebuild)" in its detail meta', () => {
    mockQueries({ runs: [run({ state: 'succeeded', dag_filter: '' })] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /succeeded/i }));
    expect(screen.getByText('all (full rebuild)')).toBeInTheDocument();
  });

  test('missing created_at / updated_at render the — placeholder instead of a date', () => {
    mockQueries({ runs: [run({ state: 'succeeded', created_at: null, updated_at: null })] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /succeeded/i }));
    // Two placeholder rows (Created + Updated) plus the list's own Created cell.
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  test('a superseded run shows the extra "Superseded" meta row', () => {
    mockQueries({ runs: [run({ state: 'succeeded', is_superseded: true })] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /succeeded/i }));
    expect(screen.getByText('Superseded')).toBeInTheDocument();
    expect(screen.getByText('A newer run replaced this one.')).toBeInTheDocument();
  });

  test('a non-superseded run never shows the Superseded row', () => {
    mockQueries({ runs: [run({ state: 'succeeded', is_superseded: false })] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /succeeded/i }));
    expect(screen.queryByText('Superseded')).not.toBeInTheDocument();
  });

  test('an error with logs_tail but no .error field surfaces logs_tail as the console text', () => {
    mockQueries({
      runs: [run({ state: 'failed', error_json: { logs_tail: 'tail output only' } })],
      log: undefined,
    });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /failed/i }));
    expect(screen.getByText('tail output only')).toBeInTheDocument();
    // No `err.phase` on this fixture → the heading has no " — phase" suffix.
    expect(screen.getByText('Error')).toBeInTheDocument();
  });

  test('an active run with no log yet and no error shows the "Waiting for output…" placeholder', () => {
    mockQueries({ runs: [run({ state: 'running' })], log: undefined });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /running/i }));
    expect(screen.getByText('Waiting for output…')).toBeInTheDocument();
  });

  test('a terminal run with no log and no error shows "No output captured."', () => {
    mockQueries({ runs: [run({ state: 'canceled', error_json: null })], log: undefined });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /canceled/i }));
    expect(screen.getByText('No output captured.')).toBeInTheDocument();
  });

  test('an unmapped/unknown run state falls back to the generic gray badge', () => {
    mockQueries({ runs: [run({ state: 'weird_future_state', dag_filter: '' })] });
    render(<RunsView />);
    const badge = screen.getByText('weird_future_state');
    expect(badge.className).toContain('bg-gray-100');
    expect(badge.className).toContain('text-gray-800');
  });
});

describe('RunsView detail expansion', () => {
  test('expanding a run shows its captured log, labeled Logs', () => {
    mockQueries({
      runs: [run({ state: 'succeeded' })],
      log: { state: 'succeeded', logs: 'visivo run complete\n3 insights built', error_json: null },
    });
    render(<RunsView />);
    expect(screen.queryByText(/3 insights built/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /succeeded/i }));
    expect(screen.getByText(/3 insights built/)).toBeInTheDocument();
    expect(screen.getByText('Logs')).toBeInTheDocument();
    // A finished run fetches once — no tail-polling.
    expect(logQueryOpts().refetchInterval).toBe(false);
  });

  test('an active run tail-polls its log so output streams in', () => {
    mockQueries({
      runs: [run({ state: 'running' })],
      log: { state: 'running', logs: 'building orders…', error_json: null },
    });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: /running/i }));
    expect(screen.getByText(/building orders…/)).toBeInTheDocument();
    expect(logQueryOpts().refetchInterval).toBe(2000);
  });

  test("a failed run's log is hidden until clicked, then shows the error heading + log", () => {
    mockQueries({
      runs: [run({ state: 'failed', error_json: { phase: 'run' } })],
      log: { state: 'failed', logs: 'boom: query failed at line 3', error_json: { phase: 'run' } },
    });
    render(<RunsView />);
    expect(screen.queryByText(/boom: query failed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /failed/i }));
    expect(screen.getByText(/boom: query failed at line 3/)).toBeInTheDocument();
    expect(screen.getByText(/Error — run/)).toBeInTheDocument();
  });
});

// Cancelling a run: the button only exists while there's something to cancel,
// and its whole job is reopening the commit gate — the state change, not
// killing compute (which the server does best-effort).
describe('RunsView cancel', () => {
  const openDetail = () => fireEvent.click(screen.getByRole('button', { expanded: false }));

  test('an active run offers a cancel button', () => {
    mockQueries({ runs: [run({ state: 'running' })], log: { logs: '' } });
    render(<RunsView />);
    openDetail();
    expect(screen.getByRole('button', { name: /cancel run/i })).toBeInTheDocument();
  });

  test('a queued run offers it too — that is the one users get stuck on', () => {
    mockQueries({ runs: [run({ state: 'queued' })], log: { logs: '' } });
    render(<RunsView />);
    openDetail();
    expect(screen.getByRole('button', { name: /cancel run/i })).toBeInTheDocument();
  });

  test.each(['succeeded', 'failed', 'canceled'])('a %s run offers no cancel button', state => {
    mockQueries({ runs: [run({ state })], log: { logs: '' } });
    render(<RunsView />);
    openDetail();
    expect(screen.queryByRole('button', { name: /cancel run/i })).not.toBeInTheDocument();
  });

  test('clicking it cancels that specific run', () => {
    cancelRun.mockResolvedValue({ status: 200, body: { state: 'canceled' } });
    mockQueries({ runs: [run({ id: 'r-target', state: 'running' })], log: { logs: '' } });
    render(<RunsView />);
    openDetail();
    fireEvent.click(screen.getByRole('button', { name: /cancel run/i }));
    expect(cancelRun).toHaveBeenCalledWith('r-target');
  });
});

describe('RunsView staged panel', () => {
  const staged = [
    { name: 'db', type: 'source', status: 'modified' },
    { name: 'orders', type: 'model', status: 'modified' },
  ];

  const setup = (state = {}) => {
    const triggerRun = jest.fn().mockResolvedValue({ success: true });
    useStore.setState({
      project: { id: 'p1' },
      stagedChanges: staged,
      runTrigger: 'manual',
      preferencesUrl: '/profile',
      latestRun: null,
      triggerRun,
      ...state,
    });
    return { triggerRun };
  };

  test('lists what a run would build', () => {
    setup();
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.getByText('db')).toBeInTheDocument();
    expect(screen.getByText('orders')).toBeInTheDocument();
    expect(screen.getByText('2 changes waiting to run')).toBeInTheDocument();
  });

  test('the button names the count so it matches the list', () => {
    setup();
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.getByRole('button', { name: 'Run 2 changes' })).toBeInTheDocument();
  });

  test('clicking it builds the staged set — no explicit filter', async () => {
    const { triggerRun } = setup();
    mockQueries({ runs: [] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Run 2 changes' }));
    // No explicit filter: the server scopes the run to the same unbuilt set it
    // listed. An explicit '' would mean "rebuild everything" — that's Run all.
    await waitFor(() => expect(triggerRun).toHaveBeenCalled());
    expect(triggerRun).not.toHaveBeenCalledWith({ dagFilter: '' });
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['runs', 'p1'] });
  });

  test('Run all stays available with nothing staged; Run changes goes inert', () => {
    // Run all is the escape hatch — the only way back when outputs are missing
    // but the fingerprints claim they are built — so it lives above the box and
    // stays enabled. The in-box button only runs the listed changes, so with
    // none it is disabled rather than doubling as Run all.
    setup({ stagedChanges: [] });
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.getByRole('button', { name: 'Run all' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Run changes' })).toBeDisabled();
    expect(screen.getByText('No changes waiting to run')).toBeInTheDocument();
  });

  test('nothing staged and the latest run succeeded: says everything built', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [run({ state: 'succeeded' })] });
    render(<RunsView />);
    expect(screen.getByText('No changes waiting to run')).toBeInTheDocument();
    expect(screen.getByText(/Everything built/)).toBeInTheDocument();
    expect(screen.queryByTestId('runs-last-run-failed')).not.toBeInTheDocument();
  });

  test('nothing staged but the latest run failed: says so with the failed job count, never "Everything built"', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [run({ state: 'failed', error_json: diagnosticsErrorJson })] });
    render(<RunsView />);
    expect(screen.getByText('Last run failed — 2 jobs failed')).toBeInTheDocument();
    expect(screen.queryByText(/Everything built/)).not.toBeInTheDocument();
    expect(screen.queryByText('No changes waiting to run')).not.toBeInTheDocument();
  });

  test('a failed run without diagnostics still says it failed, without a count', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [run({ state: 'failed', error_json: { phase: 'run' } })] });
    render(<RunsView />);
    expect(screen.getByText('Last run failed')).toBeInTheDocument();
  });

  test('a single failed job is singular', () => {
    setup({ stagedChanges: [] });
    mockQueries({
      runs: [
        run({
          state: 'failed',
          error_json: { phase: 'run', diagnostics: [diagnosticsErrorJson.diagnostics[0]] },
        }),
      ],
    });
    render(<RunsView />);
    expect(screen.getByText('Last run failed — 1 job failed')).toBeInTheDocument();
  });

  test('the failure link expands the failed run', () => {
    setup({ stagedChanges: [] });
    mockQueries({
      runs: [run({ id: 'r-bad', state: 'failed', error_json: diagnosticsErrorJson })],
      log: { state: 'failed', logs: 'boom', error_json: diagnosticsErrorJson },
    });
    render(<RunsView />);
    expect(screen.queryByTestId('run-detail-diagnostics')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show what went wrong' }));
    expect(screen.getByTestId('run-detail-diagnostics')).toBeInTheDocument();
  });

  test('changes staged and the latest run failed: keeps the count and also flags the failure', () => {
    setup();
    mockQueries({ runs: [run({ state: 'failed', error_json: diagnosticsErrorJson })] });
    render(<RunsView />);
    expect(screen.getByText('2 changes waiting to run')).toBeInTheDocument();
    expect(screen.getByTestId('runs-last-run-failed')).toHaveTextContent(
      'Last run failed — 2 jobs failed'
    );
  });

  test('nothing staged while a run is in progress: does not claim everything built', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [run({ state: 'running' })] });
    render(<RunsView />);
    expect(screen.getByText('A run is in progress')).toBeInTheDocument();
    expect(screen.queryByText(/Everything built/)).not.toBeInTheDocument();
  });

  test('nothing staged after a canceled run: does not claim everything built', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [run({ state: 'canceled' })] });
    render(<RunsView />);
    expect(screen.getByText('Last run was canceled')).toBeInTheDocument();
    expect(screen.queryByText(/Everything built/)).not.toBeInTheDocument();
  });

  test('Run all triggers a deliberate full rebuild (empty filter)', async () => {
    const { triggerRun } = setup();
    mockQueries({ runs: [] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Run all' }));
    await waitFor(() => expect(triggerRun).toHaveBeenCalledWith({ dagFilter: '' }));
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['runs', 'p1'] });
  });

  test('both run buttons are disabled while a run is in flight', () => {
    setup({ latestRun: { id: 'r1', state: 'running' } });
    mockQueries({ runs: [] });
    render(<RunsView />);
    const buttons = screen.getAllByRole('button', { name: 'Running…' });
    expect(buttons).toHaveLength(2);
    buttons.forEach(button => expect(button).toBeDisabled());
  });

  test('surfaces a refusal instead of silently doing nothing', async () => {
    const { triggerRun } = setup();
    triggerRun.mockResolvedValue({ success: false, action: 'run_in_progress' });
    mockQueries({ runs: [] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Run 2 changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already in progress');
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['runs', 'p1'] });
  });

  test('a network failure releases the buttons so the run can be retried', async () => {
    const { triggerRun } = setup();
    triggerRun.mockRejectedValue(new Error('Network unavailable'));
    mockQueries({ runs: [] });
    render(<RunsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Run all' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable');
    expect(screen.getByRole('button', { name: 'Run all' })).toBeEnabled();
  });

  test('the header names the setting and links to the profile, with no toggle', () => {
    setup();
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.getByTestId('runs-trigger-hint')).toHaveTextContent('Your edits: Manual');
    expect(screen.getByRole('link', { name: 'Change in profile' })).toHaveAttribute(
      'href',
      '/profile'
    );
    expect(screen.queryByRole('button', { name: 'Automatic' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manual' })).not.toBeInTheDocument();
  });

  test('a server without the setting shows no hint', () => {
    setup({ runTrigger: null, preferencesUrl: null });
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(screen.queryByTestId('runs-trigger-hint')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run all' })).toBeInTheDocument();
  });

  test('on Manual, an empty panel says edits wait here', () => {
    setup({ stagedChanges: [] });
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(
      screen.getByText('Everything built. Your edits to a query, model or source will wait here.')
    ).toBeInTheDocument();
  });

  test('on Automatic, an empty panel says edits queue work', () => {
    setup({ stagedChanges: [], runTrigger: 'automatic' });
    mockQueries({ runs: [] });
    render(<RunsView />);
    expect(
      screen.getByText('Everything built. Editing a query, model or source will queue work here.')
    ).toBeInTheDocument();
  });
});

describe('keeping the list current (VIS-1345)', () => {
  // The list used to carry its own `refetchInterval`. It now subscribes to the
  // runs topic, so when the cloud sidecar starts pushing `runs_changed` this
  // component does not change — the topic fetches the value either way.
  beforeEach(() => {
    mockQueryClient.setQueryData.mockClear();
    subscribe.mockClear();
    subscribe.mockReturnValue(jest.fn());
  });

  test('the list query carries no timer of its own', () => {
    mockQueries({ runs: [], log: null });

    render(<RunsView />);

    const listQuery = useQuery.mock.calls
      .map(([options]) => options)
      .find(options => options.queryKey[0] === 'runs');
    expect(listQuery.refetchInterval).toBeUndefined();
  });

  test('what the topic delivers lands in the list', () => {
    mockQueries({ runs: [], log: null });
    render(<RunsView />);

    const [topic, handler] = subscribe.mock.calls.at(-1);
    expect(topic.event).toContain('runs_changed');
    handler([{ id: 'run-9', state: 'running' }]);

    expect(mockQueryClient.setQueryData).toHaveBeenCalledWith(
      ['runs', expect.anything()],
      [{ id: 'run-9', state: 'running' }]
    );
  });

  test('it stops subscribing when the view goes away', () => {
    const unsubscribe = jest.fn();
    subscribe.mockReturnValue(unsubscribe);
    mockQueries({ runs: [], log: null });

    render(<RunsView />).unmount();

    expect(unsubscribe).toHaveBeenCalled();
  });
});

describe('RunsView header', () => {
  test('is titled for the project it is scoped to, with no subtitle', () => {
    mockQueries({ runs: [] });
    render(<RunsView />);

    expect(screen.getByRole('heading', { name: 'Project Runs' })).toBeInTheDocument();
    expect(screen.queryByText(/rebuilds the assets your changes affect/)).not.toBeInTheDocument();
  });

  test('shares its row with the run controls', () => {
    mockQueries({ runs: [] });
    render(<RunsView />);

    const heading = screen.getByRole('heading', { name: 'Project Runs' });
    const runAll = screen.getByRole('button', { name: 'Run all' });
    const panel = screen.getByTestId('runs-staged-panel');
    expect(heading.compareDocumentPosition(runAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(runAll.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('RunsView opens the run named in the URL', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  test('?run=<id> opens that row', () => {
    window.history.replaceState(null, '', '/runs?run=r2');
    mockQueries({
      runs: [run({ id: 'r1', dag_filter: '+first+' }), run({ id: 'r2', dag_filter: '+second+' })],
    });

    render(<RunsView />);

    expect(screen.getByRole('button', { expanded: true })).toHaveTextContent('+second+');
  });

  test('without ?run= no row is open', () => {
    mockQueries({ runs: [run({ id: 'r1' })] });

    render(<RunsView />);

    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument();
  });
});
