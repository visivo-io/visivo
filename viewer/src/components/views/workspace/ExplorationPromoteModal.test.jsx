import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import selectEvent from 'react-select-event';
import ExplorationPromoteModal from './ExplorationPromoteModal';
import useStore from '../../../stores/store';
import { buildPromoteChecklist } from '../../../stores/promoteChecklist';

jest.mock('../../../stores/promoteChecklist', () => ({ buildPromoteChecklist: jest.fn() }));

const row = (overrides = {}) => ({
  tier: 'model',
  type: 'model',
  name: 'orders_q',
  parentModel: null,
  status: 'new',
  valid: true,
  error: null,
  config: { sql: 'select 1' },
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  // `clearAllMocks` clears call records but drains neither the
  // `mockResolvedValueOnce` queue nor a lingering `mockResolvedValue`, so an
  // unconsumed `once` value would leak into the next test's mount.
  buildPromoteChecklist.mockReset();
  useStore.setState({
    promoteExploration: jest.fn().mockResolvedValue({ success: true, results: [], reclassificationOffers: [] }),
    setInsightProp: jest.fn(),
    updateInsightInteraction: jest.fn(),
    // Naming step (D11) — every test gets a harmless no-op unless it
    // specifically wants to assert a rename call; only rows with a generic
    // placeholder name (query_1/model/insight/chart) ever trigger these.
    renameModelTab: jest.fn(),
    renameInsight: jest.fn(),
    setChartName: jest.fn(),
    explorerModelStates: {},
  });
});

describe('ExplorationPromoteModal', () => {
  test('renders fine with no explorationId at all (no return_to lookup possible)', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    render(<ExplorationPromoteModal onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    expect(screen.queryByTestId('exploration-promote-return-to-offer')).not.toBeInTheDocument();
  });

  test('fails safe (no crash) when the dashboards collection is undefined, and closes the clean success', async () => {
    buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
    useStore.setState({
      dashboards: undefined,
      promoteExploration: jest.fn().mockResolvedValue({
        success: true,
        results: [{ type: 'chart', name: 'churn_chart', success: true, error: null }],
        reclassificationOffers: [],
      }),
    });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    // dashboards undefined must not throw; with no dashboards and no field this
    // is a clean success, so the modal closes rather than linger (VIS-1226).
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(
      screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
    ).not.toBeInTheDocument();
  });

  test('fails safe when promoteExploration resolves with no `results` array at all', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    useStore.setState({
      promoteExploration: jest.fn().mockResolvedValue({ success: true }),
    });
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    // Never crashes; simply nothing succeeded or failed to report.
    await waitFor(() =>
      expect(screen.queryByTestId('exploration-promote-error')).not.toBeInTheDocument()
    );
  });

  test('pluralizes the failure message for 2+ failed objects', async () => {
    buildPromoteChecklist.mockResolvedValue([row(), row({ name: 'flaky_a' }), row({ name: 'flaky_b' })]);
    useStore.setState({
      promoteExploration: jest.fn().mockResolvedValue({
        success: false,
        results: [
          { type: 'model', name: 'orders_q', success: true, error: null },
          { type: 'model', name: 'flaky_a', success: false, error: 'server rejected it' },
          { type: 'model', name: 'flaky_b', success: false, error: 'also rejected' },
        ],
      }),
    });
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    expect(await screen.findByTestId('exploration-promote-error')).toHaveTextContent(
      '2 objects failed to promote'
    );
  });

  test('renaming one row preserves an UNRELATED, still-unchecked sibling row\'s unchecked state (selection remap)', async () => {
    const renameModelTab = jest.fn();
    useStore.setState({ renameModelTab });
    buildPromoteChecklist
      .mockResolvedValueOnce([row(), row({ tier: 'insight', type: 'insight', name: 'sibling_insight' })])
      .mockResolvedValueOnce([
        row({ name: 'daily_orders' }),
        row({ tier: 'insight', type: 'insight', name: 'sibling_insight' }),
      ]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 2 to project'));
    // Uncheck the sibling row before renaming the model row.
    fireEvent.click(screen.getByTestId('promote-row-insight-sibling_insight-checkbox'));
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');

    const input = screen.getByTestId('promote-row-model-orders_q-name-input');
    fireEvent.change(input, { target: { value: 'daily_orders' } });
    fireEvent.blur(input);
    await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));

    // The renamed model row stays selected (it was); the sibling stays
    // UNSELECTED (it was manually unchecked) — the remap must not silently
    // re-check it just because the checklist was rebuilt.
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');
    expect(
      screen.getByTestId('promote-row-insight-sibling_insight-checkbox')
    ).not.toBeChecked();
  });

  test('saving after a rename sends the new name for the renamed row and keeps dependents selected', async () => {
    const renameModelTab = jest.fn();
    const promoteExploration = jest
      .fn()
      .mockResolvedValue({ success: true, results: [], reclassificationOffers: [] });
    useStore.setState({ renameModelTab, promoteExploration });
    buildPromoteChecklist
      .mockResolvedValueOnce([row(), row({ tier: 'insight', type: 'insight', name: 'sibling_insight' })])
      .mockResolvedValueOnce([
        row({ name: 'daily_orders' }),
        row({ tier: 'insight', type: 'insight', name: 'sibling_insight' }),
      ]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
    fireEvent.change(input, { target: { value: 'daily_orders' } });
    fireEvent.blur(input);
    await screen.findByTestId('promote-row-model-daily_orders-name-input');
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    await waitFor(() => expect(promoteExploration).toHaveBeenCalled());
    expect(promoteExploration.mock.calls[0][1]).toEqual([
      { type: 'model', name: 'daily_orders' },
      { type: 'insight', name: 'sibling_insight' },
    ]);
  });

  test('clicking Save while a rename is still rebuilding waits and sends the new name', async () => {
    const renameModelTab = jest.fn();
    const promoteExploration = jest
      .fn()
      .mockResolvedValue({ success: true, results: [], reclassificationOffers: [] });
    useStore.setState({ renameModelTab, promoteExploration });
    let release;
    buildPromoteChecklist
      .mockResolvedValueOnce([row()])
      .mockImplementationOnce(
        () => new Promise(resolve => (release = () => resolve([row({ name: 'daily_orders' })])))
      );
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
    fireEvent.change(input, { target: { value: 'daily_orders' } });
    fireEvent.blur(input);
    await waitFor(() => expect(renameModelTab).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    expect(promoteExploration).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    await waitFor(() => expect(promoteExploration).toHaveBeenCalled());
    expect(promoteExploration.mock.calls[0][1]).toEqual([{ type: 'model', name: 'daily_orders' }]);
  });

  test('shows a loading state while the checklist builds', () => {
    buildPromoteChecklist.mockReturnValue(new Promise(() => {})); // never resolves
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    expect(screen.getByText('Checking your draft…')).toBeInTheDocument();
  });

  // P4-D1: `useWorkspaceTabShortcuts.js`'s `hasBlockingModal` guard finds
  // blocking modals purely via `[aria-modal="true"]` in the DOM — this pins
  // that the promote modal actually carries that marker (a regression here
  // would silently reopen the keyboard-shortcut race the guard exists to
  // close, with no test failure anywhere near this file to point at it).
  test('renders with role="dialog" aria-modal="true" (required by the shortcut-suppression guard)', () => {
    buildPromoteChecklist.mockReturnValue(new Promise(() => {}));
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Save to project' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  test('shows "No changes to save" when the checklist is empty', async () => {
    buildPromoteChecklist.mockResolvedValue([]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    expect(await screen.findByText('No changes to save.')).toBeInTheDocument();
  });

  test('groups rows under their tier heading', async () => {
    buildPromoteChecklist.mockResolvedValue([
      row(),
      row({ tier: 'field', type: 'metric', name: 'churn_rate', parentModel: 'orders_q' }),
      row({ tier: 'insight', type: 'insight', name: 'churn_by_cohort' }),
      row({ tier: 'chart', type: 'chart', name: 'churn_chart' }),
    ]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    expect(await screen.findByText('MODELS')).toBeInTheDocument();
    expect(screen.getByText('METRICS / DIMENSIONS')).toBeInTheDocument();
    expect(screen.getByText('INSIGHTS')).toBeInTheDocument();
    expect(screen.getByText('CHART')).toBeInTheDocument();
  });

  test('shows the parentModel suffix for a field row', async () => {
    buildPromoteChecklist.mockResolvedValue([
      row({ tier: 'field', type: 'metric', name: 'churn_rate', parentModel: 'orders_q' }),
    ]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('promote-row-metric-churn_rate')).toHaveTextContent('(→ orders_q)')
    );
  });

  test('default selection: every valid row is pre-checked', async () => {
    buildPromoteChecklist.mockResolvedValue([row(), row({ name: 'bad', valid: false, error: 'boom' })]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('promote-row-model-orders_q-checkbox')).toBeChecked()
    );
    expect(screen.getByTestId('promote-row-model-bad-checkbox')).not.toBeChecked();
    expect(screen.getByTestId('promote-row-model-bad-checkbox')).toBeDisabled();
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');
  });

  test('a failed row is visible, flagged, and un-checkable — never blocks a valid sibling', async () => {
    buildPromoteChecklist.mockResolvedValue([
      row(),
      row({ name: 'bad_ratio', valid: false, error: 'expression fails: sqlglot parse error' }),
    ]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('promote-row-model-bad_ratio-verdict')).toHaveTextContent(
        'expression fails'
      )
    );
    // Clicking the disabled checkbox does nothing.
    fireEvent.click(screen.getByTestId('promote-row-model-bad_ratio-checkbox'));
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');
  });

  test('a "modified" row shows "updates existing ✎"', async () => {
    buildPromoteChecklist.mockResolvedValue([row({ status: 'modified' })]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('promote-row-model-orders_q-verdict')).toHaveTextContent(
        'updates existing'
      )
    );
  });

  test('unchecking a row excludes it from the selection count', async () => {
    buildPromoteChecklist.mockResolvedValue([row(), row({ tier: 'insight', type: 'insight', name: 'i' })]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 2 to project'));
    fireEvent.click(screen.getByTestId('promote-row-model-orders_q-checkbox'));
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');
  });

  test('re-checking a previously-unchecked row re-includes it in the selection count', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project'));
    const checkbox = screen.getByTestId('promote-row-model-orders_q-checkbox');
    fireEvent.click(checkbox); // uncheck
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 0 to project');
    fireEvent.click(checkbox); // re-check
    expect(screen.getByTestId('exploration-promote-submit')).toHaveTextContent('Save 1 to project');
  });

  test('Promote submit button is disabled with zero rows selected', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('promote-row-model-orders_q-checkbox'));
    expect(screen.getByTestId('exploration-promote-submit')).toBeDisabled();
  });

  test('promoting a model keeps the modal open via the Semantic-Layer offer, shows the success message, and closes on Close', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    const promoteExploration = jest
      .fn()
      .mockResolvedValue({ success: true, results: [{ type: 'model', name: 'orders_q', success: true, error: null }], reclassificationOffers: [] });
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    await waitFor(() =>
      expect(promoteExploration).toHaveBeenCalledWith('exp_1', [{ type: 'model', name: 'orders_q' }])
    );
    // VIS-1226: a clean success closes, but a promoted MODEL is an OFFER (its
    // "View in the Semantic Layer" prompt), so THIS run legitimately stays open
    // showing the success message + that offer until the user dismisses it.
    expect(await screen.findByTestId('exploration-promote-success')).toHaveTextContent(
      'Saved 1 object to project.'
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('exploration-promote-cancel')).toHaveTextContent('Close');
    // Every selected row saved, so the submit button has nothing left to do —
    // "Close" is the only footer action while the offer lingers.
    expect(screen.queryByTestId('exploration-promote-submit')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('exploration-promote-cancel'));
    expect(onClose).toHaveBeenCalled();
  });

  test('VIS-1226: a clean success with nothing to act on auto-closes without a receipt or toast', async () => {
    // A promote that yields no failed row, no reclassification, no chart to
    // place, and no model/metric/dimension to jump to = nothing to decide, so
    // it closes immediately. (Only an insight here.)
    buildPromoteChecklist.mockResolvedValue([row({ tier: 'insight', type: 'insight', name: 'my_insight' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: true,
      results: [{ type: 'insight', name: 'my_insight', success: true, error: null }],
      reclassificationOffers: [],
    });
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    // No lingering receipt: the success banner never renders on the close path.
    expect(screen.queryByTestId('exploration-promote-success')).not.toBeInTheDocument();
  });

  test('a partial failure stays open and shows the error, does not auto-close', async () => {
    buildPromoteChecklist.mockResolvedValue([row(), row({ name: 'flaky' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: false,
      results: [
        { type: 'model', name: 'orders_q', success: true, error: null },
        { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
      ],
      reclassificationOffers: [],
    });
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    await waitFor(() =>
      expect(screen.getByTestId('exploration-promote-error')).toHaveTextContent('server rejected it')
    );
    expect(onClose).not.toHaveBeenCalled();
    // A row failed, so the submit button stays available to retry after a fix.
    expect(screen.getByTestId('exploration-promote-submit')).toBeInTheDocument();
  });

  // P5-D2 (e2e-gap-review.md "Final delta pass") — a partial-failure promote
  // must not forfeit the succeeded rows' own success messaging: the error and
  // success banners are independent, not mutually exclusive.
  test('a partial failure still shows the success banner for the rows that DID succeed', async () => {
    buildPromoteChecklist.mockResolvedValue([row(), row({ name: 'flaky' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: false,
      results: [
        { type: 'model', name: 'orders_q', success: true, error: null },
        { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
      ],
      reclassificationOffers: [],
    });
    useStore.setState({ promoteExploration });
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    await screen.findByTestId('exploration-promote-error');
    // Both banners coexist — the failure of 'flaky' must never hide that
    // 'orders_q' really did promote.
    expect(screen.getByTestId('exploration-promote-success')).toHaveTextContent('Saved 1 object to project');
  });

  // Overall success===false but zero rows actually succeeded — the success
  // banner (which would otherwise read "Promoted 0 objects") must stay hidden.
  test('a total failure (zero succeeded rows) shows only the error banner, never "Promoted 0 objects"', async () => {
    buildPromoteChecklist.mockResolvedValue([row({ name: 'flaky' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: false,
      results: [{ type: 'model', name: 'flaky', success: false, error: 'server rejected it' }],
      reclassificationOffers: [],
    });
    useStore.setState({ promoteExploration });
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    await screen.findByTestId('exploration-promote-error');
    expect(screen.queryByTestId('exploration-promote-success')).not.toBeInTheDocument();
  });

  test('a reclassification offer stays open and renders the FieldSwapOfferBanner', async () => {
    buildPromoteChecklist.mockResolvedValue([row({ tier: 'field', type: 'metric' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: true,
      results: [{ type: 'metric', name: 'orders_q', success: true, error: null }],
      reclassificationOffers: [
        {
          promotedType: 'metric',
          promotedName: 'orders_q',
          slots: [{ insightName: 'other', location: 'prop', key: 'y', swapTo: { kind: 'metricRef', ref: 'orders_q' } }],
        },
      ],
    });
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());

    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    expect(await screen.findByTestId('field-swap-offer-banner')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('dismissing a reclassification offer removes just that offer from the list', async () => {
    buildPromoteChecklist.mockResolvedValue([row({ tier: 'field', type: 'metric' })]);
    const promoteExploration = jest.fn().mockResolvedValue({
      success: true,
      results: [{ type: 'metric', name: 'orders_q', success: true, error: null }],
      reclassificationOffers: [
        {
          promotedType: 'metric',
          promotedName: 'orders_q',
          slots: [{ insightName: 'other', location: 'prop', key: 'y', swapTo: { kind: 'metricRef', ref: 'orders_q' } }],
        },
      ],
    });
    useStore.setState({ promoteExploration });
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));
    await screen.findByTestId('field-swap-offer-banner');

    fireEvent.click(screen.getByTestId('field-swap-offer-orders_q-dismiss'));

    expect(screen.queryByTestId('field-swap-offer-banner')).not.toBeInTheDocument();
  });

  test('Cancel closes without ever calling promoteExploration', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    const promoteExploration = jest.fn();
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    expect(await screen.findByTestId('exploration-promote-cancel')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('exploration-promote-cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(promoteExploration).not.toHaveBeenCalled();
  });

  test('clicking the backdrop closes the modal (same as Cancel)', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await screen.findByTestId('exploration-promote-cancel');
    fireEvent.click(screen.getByTestId('exploration-promote-modal'));
    expect(onClose).toHaveBeenCalled();
  });

  test('clicking a CHILD of the backdrop (the dialog card itself) does not close it', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await screen.findByTestId('exploration-promote-cancel');
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });

  test('clicking the backdrop while a promote is in flight does NOT close the modal', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    let resolvePromote;
    const promoteExploration = jest.fn(
      () => new Promise(resolve => { resolvePromote = resolve; })
    );
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    fireEvent.click(screen.getByTestId('exploration-promote-modal'));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolvePromote({ success: true, results: [], reclassificationOffers: [] });
    });
  });

  test('Escape closes the modal (same as Cancel) without promoting', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    const promoteExploration = jest.fn();
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await screen.findByTestId('exploration-promote-cancel');

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(promoteExploration).not.toHaveBeenCalled();
  });

  test('Escape while a promote is in flight does NOT close the modal', async () => {
    buildPromoteChecklist.mockResolvedValue([row()]);
    let resolvePromote;
    const promoteExploration = jest.fn(
      () => new Promise(resolve => { resolvePromote = resolve; })
    );
    useStore.setState({ promoteExploration });
    const onClose = jest.fn();
    render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('exploration-promote-submit'));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolvePromote({ success: true, results: [], reclassificationOffers: [] });
    });
  });

  // VIS-1068 — dashboard round-trip completion ("Place in <dashboard>").
  describe('return_to / "Place in <dashboard>"', () => {
    const seedReturnTo = (returnTo, extra = {}) => {
      useStore.setState({
        workspaceExplorations: {
          byId: { exp_1: { id: 'exp_1', returnTo } },
          order: ['exp_1'],
        },
        dashboards: [{ name: 'sales' }],
        openWorkspaceTab: jest.fn(),
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: true }),
        consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: true }),
        ...extra,
      });
    };

    const promoteChartResult = (extra = {}) => ({
      success: true,
      results: [{ type: 'chart', name: 'churn_chart', tier: 'chart', success: true, error: null }],
      reclassificationOffers: [],
      ...extra,
    });

    // ux-audit.md "post-promote offers never appear" finding (⚠
    // conflicts-with-e2e — promote-roundtrip #9): without a return_to
    // intent, the OLD offer stays absent, but the fix's fallback offer
    // (reusing the same placement plumbing) now appears instead — the
    // promote -> dashboard round-trip is never a dead end just because the
    // user didn't enter through the one narrow "+New Chart" path.
    test('no return_to-specific offer without a return_to on the exploration — the generic fallback offer appears instead', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(screen.queryByTestId('exploration-promote-return-to-offer')).not.toBeInTheDocument();
      const fallback = screen.getByTestId('exploration-promote-fallback-dashboard-offer');
      expect(fallback).toHaveTextContent('churn_chart');
    });

    test('closes on a clean success when a chart is promoted but no dashboards exist to place it in (VIS-1226)', async () => {
      seedReturnTo(null, { dashboards: [] });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      // No dashboards to offer and no field to jump to -> nothing to act on, so
      // the modal closes instead of lingering on a bare "Saved" receipt.
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('no fallback offer when no chart was promoted this run (even with no return_to)', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('the return_to-specific offer takes priority — the fallback never shows alongside it', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('accepting the fallback offer places the chart in the chosen dashboard, navigates, and closes', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));

      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledWith(
          'sales',
          'churn_chart'
        )
      );
      await waitFor(() =>
        expect(useStore.getState().openWorkspaceTab).toHaveBeenCalledWith({
          id: 'dashboard:sales',
          type: 'dashboard',
          name: 'sales',
        })
      );
      expect(onClose).toHaveBeenCalled();
    });

    test('Escape with the dashboard picker open closes only the picker; the next Escape closes the modal', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      const offer = await screen.findByTestId('exploration-promote-fallback-dashboard-offer');
      const input = within(offer).getByRole('combobox');
      selectEvent.openMenu(input);
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.keyDown(input, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('a fallback placement failure shows an inline error and does not close', async () => {
      seedReturnTo(null, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false, error: 'slot taken' }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-fallback-place-error')).toHaveTextContent(
          'slot taken'
        )
      );
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a fallback placement failure with no `error` field falls back to a generic message', async () => {
      seedReturnTo(null, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');
      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));
      expect(
        await screen.findByTestId('exploration-promote-fallback-place-error')
      ).toHaveTextContent('Could not place the chart in the dashboard');
    });

    test('no offer when return_to is set but no chart was promoted this run', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(screen.queryByTestId('exploration-promote-return-to-offer')).not.toBeInTheDocument();
    });

    test('accepting places the chart, consumes return_to, navigates to the dashboard tab, and closes', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-return-to-offer');
      expect(offer).toHaveTextContent('churn_chart');
      expect(offer).toHaveTextContent('sales');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledWith(
          'sales',
          'churn_chart',
          'r1-i1'
        )
      );
      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledWith('exp_1')
      );
      await waitFor(() =>
        expect(useStore.getState().openWorkspaceTab).toHaveBeenCalledWith({
          id: 'dashboard:sales',
          type: 'dashboard',
          name: 'sales',
        })
      );
      expect(onClose).toHaveBeenCalled();
    });

    test('declining consumes return_to (explicit choice), does not place or navigate, and does not close', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledWith('exp_1')
      );
      expect(useStore.getState().placeChartInDashboardSlot).not.toHaveBeenCalled();
      expect(useStore.getState().openWorkspaceTab).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a return_to whose dashboard no longer exists renders the offer DISABLED with a tooltip', async () => {
      seedReturnTo({ dashboard: 'deleted-dashboard' }, { dashboards: [{ name: 'sales' }] });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const placeButton = await screen.findByTestId('exploration-promote-place-in-dashboard');
      expect(placeButton).toBeDisabled();
      expect(placeButton).toHaveAttribute('title', '"deleted-dashboard" no longer exists');
      // Still consumable via decline even though placement is disabled.
      expect(screen.getByTestId('exploration-promote-decline-placement')).toBeEnabled();
    });

    // P5-D2 — the offer must key on the CHART row's own success, never on
    // whether every selected row promoted (a sibling model/metric failing is
    // "normal" partial promotion, per handlePromote's own docstring).
    test('a partial-failure promote that includes a successfully-promoted chart still renders the Place-in-dashboard offer', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'chart', type: 'chart', name: 'churn_chart' }),
        row({ name: 'flaky' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: false,
          results: [
            { type: 'chart', name: 'churn_chart', success: true, error: null },
            { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-return-to-offer');
      expect(offer).toHaveTextContent('churn_chart');
      // The error for the sibling failure coexists, not either/or.
      expect(screen.getByTestId('exploration-promote-error')).toHaveTextContent('server rejected it');
    });

    // P5-D5 — declining is no longer a bare fire-and-forget: a failed
    // consume-return-to must surface an error and keep the button re-clickable
    // rather than silently letting the offer resurface with no feedback.
    test('a failed decline surfaces an inline error and leaves the offer re-declinable', async () => {
      seedReturnTo(
        { dashboard: 'sales' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false, error: 'network blip' }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-decline-error')).toHaveTextContent('network blip')
      );
      // The offer itself is still present (return_to was never actually
      // cleared server-side) and the decline button is re-clickable, not
      // stuck disabled.
      expect(screen.getByTestId('exploration-promote-return-to-offer')).toBeInTheDocument();
      expect(screen.getByTestId('exploration-promote-decline-placement')).toBeEnabled();
    });

    test('a failed decline with no `error` field falls back to a generic message', async () => {
      seedReturnTo(
        { dashboard: 'sales' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');
      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));
      expect(await screen.findByTestId('exploration-promote-decline-error')).toHaveTextContent(
        'Could not dismiss the placement offer'
      );
    });

    test('a placement failure shows an inline error and does not consume return_to or close', async () => {
      seedReturnTo({ dashboard: 'sales' }, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false, error: 'slot taken' }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent('slot taken')
      );
      expect(useStore.getState().consumeExplorationReturnTo).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a placement failure with no `error` field falls back to a generic message', async () => {
      seedReturnTo({ dashboard: 'sales' }, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');
      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));
      expect(await screen.findByTestId('exploration-promote-place-error')).toHaveTextContent(
        'Could not place the chart in the dashboard'
      );
    });

    // P6-D10 (e2e-gap-review.md "Phase 6 delta pass") — the ACCEPT path
    // (unlike decline, P5-D5) never checked consumeExplorationReturnTo's
    // `{success: false}` return. A consume failure after a successful
    // placement must surface an error and NOT navigate/close — closing here
    // would hide that `return_to` is still persisted, letting the offer
    // resurface on a later promote and risk a duplicate dashboard slot.
    test('a consume-return-to failure AFTER a successful placement surfaces an error and does not navigate or close', async () => {
      seedReturnTo(
        { dashboard: 'sales', slot: 'r1-i1' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false, error: 'write conflict' }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      // The chart WAS placed — that call still fires and succeeds.
      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledTimes(1)
      );
      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent(
          'write conflict'
        )
      );
      expect(useStore.getState().openWorkspaceTab).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a consume-return-to failure with no `error` field falls back to a generic message', async () => {
      seedReturnTo(
        { dashboard: 'sales', slot: 'r1-i1' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');
      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));
      expect(await screen.findByTestId('exploration-promote-place-error')).toHaveTextContent(
        'Chart placed, but could not clear the placement prompt'
      );
    });

    // P5-D4 — a real double-click can dispatch both events before React
    // re-renders the button `disabled`; the synchronous `placingRef` guard
    // must stop the second call regardless (mirrors ExplorationPane's
    // `duplicatingRef`, VIS-1084/VIS-1086).
    test('rapid double-click on Place-in-dashboard fires exactly one placement', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      const button = screen.getByTestId('exploration-promote-place-in-dashboard');
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledTimes(1)
      );
      expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledTimes(1);
    });

    // P6-D11 (e2e-gap-review.md "Phase 6 delta pass") — handleDeclinePlacement
    // was made async in the same P5-D5 pass that added `placingRef` to the
    // adjacent "Place" button, but never got its own in-flight guard. Mirrors
    // the double-click test above for the decline button.
    test('rapid double-click on Not-now fires exactly one consume call', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      const button = screen.getByTestId('exploration-promote-decline-placement');
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledTimes(1)
      );
    });
  });

  // VIS-1069 — Semantic Layer reciprocal ("View in Semantic Layer").
  describe('View in Semantic Layer', () => {
    const promoteFieldResult = (extra = {}) => ({
      success: true,
      results: [{ type: 'metric', name: 'churn_rate', tier: 'field', success: true, error: null }],
      reclassificationOffers: [],
      ...extra,
    });

    // ux-audit.md "post-promote offers never appear" finding
    // (⚠ conflicts-with-e2e — promote-roundtrip #9): a MODEL is exactly as
    // semantic-layer-visible as a metric/dimension (same ERD), so promoting
    // one — the single most common promote-roundtrip outcome — now offers
    // this too. This is the fix; see the too-narrow-condition note on
    // `promotedField` in the component.
    test('promoting a model (the common case — no metric/dimension involved) also offers "View in Semantic Layer"', async () => {
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('orders_q');
    });

    test('closes on a clean success when only an insight (no model/metric/dimension/chart) was promoted (VIS-1226)', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'insight', type: 'insight', name: 'my_insight' })]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'insight', name: 'my_insight', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      // Nothing to act on -> closes like every other modal (VIS-1226).
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        screen.queryByTestId('exploration-promote-semantic-layer-offer')
      ).not.toBeInTheDocument();
    });

    // P5-D2 — same offer-keys-on-row-success fix as the dashboard offer above.
    test('a partial-failure promote that includes a successfully-promoted field still renders the View-in-Semantic-Layer offer', async () => {
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'field', type: 'metric', name: 'churn_rate' }),
        row({ name: 'flaky' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: false,
          results: [
            { type: 'metric', name: 'churn_rate', success: true, error: null },
            { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');
      expect(screen.getByTestId('exploration-promote-error')).toHaveTextContent('server rejected it');
    });

    test('a run that publishes BOTH a model and a metric names the METRIC, not the dependency-ordered model', async () => {
      // Composed-gate regression: promote results are dependency-ordered, so a
      // metric's own model is always first. A plain `find()` over "metric,
      // dimension, or model" therefore named the incidental model rather than
      // the field the user just built.
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'model', type: 'model', name: 'orders_q' }),
        row({ tier: 'field', type: 'metric', name: 'churn_rate' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [
            { type: 'model', name: 'orders_q', success: true, error: null },
            { type: 'metric', name: 'churn_rate', success: true, error: null },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');
      expect(offer).not.toHaveTextContent('orders_q');
    });

    test('promoting a metric offers "View in Semantic Layer"; accepting sets the focus intent, opens the tab, and closes', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'field', type: 'metric', name: 'churn_rate' })]);
      const setWorkspaceSemanticLayerFocusIntent = jest.fn();
      const openWorkspaceTab = jest.fn();
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue(promoteFieldResult()),
        setWorkspaceSemanticLayerFocusIntent,
        openWorkspaceTab,
      });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');

      fireEvent.click(screen.getByTestId('exploration-promote-view-in-semantic-layer'));

      expect(setWorkspaceSemanticLayerFocusIntent).toHaveBeenCalledWith({
        objectKey: 'metric:churn_rate',
      });
      expect(openWorkspaceTab).toHaveBeenCalledWith({
        id: 'semantic-layer:semantic-layer',
        type: 'semantic-layer',
        name: 'semantic-layer',
      });
      expect(onClose).toHaveBeenCalled();
    });
  });

  // D11 / ux-audit.md "Promote has no naming step — project polluted with
  // 'query_1' and 'insight'" + "Promote dialog will publish objects named
  // 'chart'/'insight' with no rename step".
  describe('naming step (D11)', () => {
    test('a new model/insight/chart row renders as an editable name field, not static text', async () => {
      buildPromoteChecklist.mockResolvedValue([
        row(),
        row({ tier: 'insight', type: 'insight', name: 'churn_by_cohort' }),
        row({ tier: 'chart', type: 'chart', name: 'churn_chart' }),
      ]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      expect(await screen.findByTestId('promote-row-model-orders_q-name-input')).toHaveValue('orders_q');
      expect(screen.getByTestId('promote-row-insight-churn_by_cohort-name-input')).toHaveValue(
        'churn_by_cohort'
      );
      expect(screen.getByTestId('promote-row-chart-churn_chart-name-input')).toHaveValue('churn_chart');
    });

    test('a field (metric/dimension) row is never a rename field — it is already user-named', async () => {
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'field', type: 'metric', name: 'churn_rate', parentModel: 'orders_q' }),
      ]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await screen.findByTestId('promote-row-metric-churn_rate');
      expect(
        screen.queryByTestId('promote-row-metric-churn_rate-name-input')
      ).not.toBeInTheDocument();
    });

    test('a "modified" (update-by-name) row is never a rename field — its real name is not up for grabs', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ status: 'modified' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await screen.findByTestId('promote-row-model-orders_q');
      expect(
        screen.queryByTestId('promote-row-model-orders_q-name-input')
      ).not.toBeInTheDocument();
    });

    test('a brand-new model row still carrying a generic placeholder name is auto-suggested a real one, anchored on its bound source', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({
        renameModelTab,
        explorerModelStates: { query_1: { sourceName: 'orders' } },
      });
      // Only ONE buildPromoteChecklist call — applying the suggestion
      // patches the already-fetched row locally rather than re-fetching
      // (a real e2e regression: a second full checklist rebuild here, each
      // row re-validated over the network, is exactly what pushed several
      // "click Save, then immediately click Submit" stories past their
      // assumed-instant window and timed them out).
      buildPromoteChecklist.mockResolvedValue([row({ name: 'query_1' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('query_1', 'orders-query'));
      expect(buildPromoteChecklist).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByTestId('promote-row-model-orders-query-name-input')
      ).toHaveValue('orders-query');
    });

    test('a field row referencing a just-renamed model shows the model\'s NEW name in its "(→ …)" suffix', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({
        renameModelTab,
        explorerModelStates: { query_1: { sourceName: 'orders' } },
      });
      buildPromoteChecklist.mockResolvedValue([
        row({ name: 'query_1' }),
        row({ tier: 'field', type: 'metric', name: 'total', parentModel: 'query_1' }),
      ]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('query_1', 'orders-query'));
      expect(await screen.findByTestId('promote-row-metric-total')).toHaveTextContent(
        '(→ orders-query)'
      );
    });

    test('a generic name with no resolvable anchor (no bound source) is left as-is — still editable, never guessed', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab, explorerModelStates: { query_1: {} } });
      buildPromoteChecklist.mockResolvedValue([row({ name: 'query_1' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      expect(await screen.findByTestId('promote-row-model-query_1-name-input')).toHaveValue('query_1');
      expect(renameModelTab).not.toHaveBeenCalled();
    });

    test('committing a valid new name renames the row via the store action and the checklist reflects it', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist
        .mockResolvedValueOnce([row()])
        .mockResolvedValueOnce([row({ name: 'daily_orders' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'daily_orders' } });
      fireEvent.blur(input);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));
      expect(
        await screen.findByTestId('promote-row-model-daily_orders-name-input')
      ).toHaveValue('daily_orders');
    });

    test("committing row A's rename never clobbers text already typed into row B (in-flight draft survives the rebuild)", async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      let resolveRebuild;
      buildPromoteChecklist
        .mockResolvedValueOnce([
          row(),
          row({ tier: 'insight', type: 'insight', name: 'my_insight' }),
        ])
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              resolveRebuild = resolve;
            })
        );
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const modelInput = await screen.findByTestId('promote-row-model-orders_q-name-input');
      const insightInput = screen.getByTestId('promote-row-insight-my_insight-name-input');

      fireEvent.change(modelInput, { target: { value: 'daily_orders' } });
      fireEvent.blur(modelInput);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));

      fireEvent.change(insightInput, { target: { value: 'churn_by_cohort' } });
      expect(insightInput).toHaveValue('churn_by_cohort');

      await act(async () => {
        resolveRebuild([
          row({ name: 'daily_orders' }),
          row({ tier: 'insight', type: 'insight', name: 'my_insight' }),
        ]);
      });
      expect(screen.getByTestId('promote-row-insight-my_insight-name-input')).toHaveValue(
        'churn_by_cohort'
      );
      expect(screen.getByTestId('promote-row-model-daily_orders-name-input')).toHaveValue(
        'daily_orders'
      );
    });

    test("row B's preserved in-flight draft still commits on its own blur after A's rebuild", async () => {
      const renameModelTab = jest.fn();
      const renameInsight = jest.fn();
      useStore.setState({ renameModelTab, renameInsight });
      let resolveRebuild;
      buildPromoteChecklist
        .mockResolvedValueOnce([
          row(),
          row({ tier: 'insight', type: 'insight', name: 'my_insight' }),
        ])
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              resolveRebuild = resolve;
            })
        )
        .mockResolvedValueOnce([
          row({ name: 'daily_orders' }),
          row({ tier: 'insight', type: 'insight', name: 'churn_by_cohort' }),
        ]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const modelInput = await screen.findByTestId('promote-row-model-orders_q-name-input');

      fireEvent.change(modelInput, { target: { value: 'daily_orders' } });
      fireEvent.blur(modelInput);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));
      fireEvent.change(screen.getByTestId('promote-row-insight-my_insight-name-input'), {
        target: { value: 'churn_by_cohort' },
      });
      await act(async () => {
        resolveRebuild([
          row({ name: 'daily_orders' }),
          row({ tier: 'insight', type: 'insight', name: 'my_insight' }),
        ]);
      });

      fireEvent.blur(screen.getByTestId('promote-row-insight-my_insight-name-input'));

      await waitFor(() =>
        expect(renameInsight).toHaveBeenCalledWith('my_insight', 'churn_by_cohort')
      );
      expect(
        await screen.findByTestId('promote-row-insight-churn_by_cohort-name-input')
      ).toHaveValue('churn_by_cohort');
    });

    test("a rename the store silently REFUSES snaps the field back — it never keeps displaying a name the save won't use", async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValueOnce([row()]).mockResolvedValueOnce([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'daily_orders' } });
      expect(input).toHaveValue('daily_orders');
      fireEvent.blur(input);

      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));
      // The rebuild has landed once the field is re-enabled — `renamingKey`
      // is cleared last.
      await waitFor(() =>
        expect(screen.getByTestId('promote-row-model-orders_q-name-input')).toBeEnabled()
      );
      expect(screen.getByTestId('promote-row-model-orders_q-name-input')).toHaveValue('orders_q');
      expect(screen.getByTestId('promote-row-model-orders_q-checkbox')).toBeInTheDocument();
    });

    test.each([
      ['model', 'model', 'orders_q'],
      ['insight', 'insight', 'my_insight'],
    ])(
      '%s row loaded from an existing object is not renamable even when the diff reads it as new',
      async (tier, type, name) => {
        buildPromoteChecklist.mockResolvedValueOnce([row({ tier, type, name, isNew: false })]);
        render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
        expect(
          await screen.findByTestId(`promote-row-${type}-${name}-checkbox`)
        ).toBeInTheDocument();
        expect(screen.queryByTestId(`promote-row-${type}-${name}-name-input`)).toBeNull();
        expect(screen.getByText(name)).toBeInTheDocument();
      }
    );

    test('renaming a row back to a name it previously had does not resurrect that name\'s stale draft', async () => {
      const renameInsight = jest.fn();
      useStore.setState({ renameInsight });
      const insightRow = name => row({ tier: 'insight', type: 'insight', name });
      buildPromoteChecklist
        .mockResolvedValueOnce([insightRow('my_insight')])
        .mockResolvedValueOnce([insightRow('temp_name')])
        .mockResolvedValueOnce([insightRow('my_insight')]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);

      const first = await screen.findByTestId('promote-row-insight-my_insight-name-input');
      fireEvent.change(first, { target: { value: 'temp_name' } });
      fireEvent.blur(first);
      await waitFor(() => expect(renameInsight).toHaveBeenCalledWith('my_insight', 'temp_name'));
      const second = await screen.findByTestId('promote-row-insight-temp_name-name-input');
      expect(second).toHaveValue('temp_name');

      fireEvent.change(second, { target: { value: 'my_insight' } });
      fireEvent.blur(second);
      await waitFor(() => expect(renameInsight).toHaveBeenCalledWith('temp_name', 'my_insight'));

      const back = await screen.findByTestId('promote-row-insight-my_insight-name-input');
      expect(back).toHaveValue('my_insight');
      // A resurrected draft would fire a third, unasked-for rename here.
      fireEvent.blur(back);
      await waitFor(() => expect(renameInsight).toHaveBeenCalledTimes(2));
    });

    test('committing a rename on an INSIGHT row calls renameInsight (not renameModelTab)', async () => {
      const renameInsight = jest.fn();
      useStore.setState({ renameInsight });
      buildPromoteChecklist
        .mockResolvedValueOnce([row({ tier: 'insight', type: 'insight', name: 'churn_by_cohort' })])
        .mockResolvedValueOnce([row({ tier: 'insight', type: 'insight', name: 'renamed_insight' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-insight-churn_by_cohort-name-input');
      fireEvent.change(input, { target: { value: 'renamed_insight' } });
      fireEvent.blur(input);
      await waitFor(() =>
        expect(renameInsight).toHaveBeenCalledWith('churn_by_cohort', 'renamed_insight')
      );
      expect(
        await screen.findByTestId('promote-row-insight-renamed_insight-name-input')
      ).toHaveValue('renamed_insight');
    });

    test('committing a rename on a CHART row calls setChartName (not renameModelTab)', async () => {
      const setChartName = jest.fn();
      useStore.setState({ setChartName });
      buildPromoteChecklist
        .mockResolvedValueOnce([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })])
        .mockResolvedValueOnce([row({ tier: 'chart', type: 'chart', name: 'renamed_chart' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-chart-churn_chart-name-input');
      fireEvent.change(input, { target: { value: 'renamed_chart' } });
      fireEvent.blur(input);
      await waitFor(() => expect(setChartName).toHaveBeenCalledWith('renamed_chart'));
      expect(
        await screen.findByTestId('promote-row-chart-renamed_chart-name-input')
      ).toHaveValue('renamed_chart');
    });

    // A collision the pure suggestion logic couldn't foresee (fail-open, not
    // fail-blocking): the auto-suggest pass must not crash the modal — the
    // placeholder name stays and the row is still a normal editable field.
    test('a collision during auto-suggestion (initial load) fails open — no crash, placeholder name stays editable', async () => {
      const renameModelTab = jest.fn(() => {
        throw Object.assign(new Error('Name "orders-query" is already in use. Choose a different name.'), {
          code: 'NAME_COLLISION',
        });
      });
      useStore.setState({
        renameModelTab,
        explorerModelStates: { query_1: { sourceName: 'orders' } },
      });
      buildPromoteChecklist.mockResolvedValue([row({ name: 'query_1' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('query_1', 'orders-query'));
      // The collision means the suggestion never "took" — the row keeps its
      // original (still-editable) name rather than the modal crashing.
      expect(
        await screen.findByTestId('promote-row-model-query_1-name-input')
      ).toHaveValue('query_1');
    });

    // Clearing the field to blank is the same "nothing to commit" path as
    // re-typing the unchanged name — covers the OTHER side of that OR.
    test('clearing a name to blank on blur is a no-op — reverts to the current name, no rename call, no error', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValue([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.blur(input);
      await waitFor(() => expect(input).toHaveValue('orders_q'));
      expect(renameModelTab).not.toHaveBeenCalled();
      expect(
        screen.queryByTestId('promote-row-model-orders_q-name-error')
      ).not.toBeInTheDocument();
    });

    test('an invalid name shows a human validation message inline and never calls the rename action', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValue([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'not a valid name!' } });
      fireEvent.blur(input);
      expect(
        await screen.findByTestId('promote-row-model-orders_q-name-error')
      ).toHaveTextContent('letters, numbers');
      expect(renameModelTab).not.toHaveBeenCalled();
    });

    test('a name collision surfaces the store action\'s own error message inline, never a raw exception', async () => {
      const collisionError = new Error('Name "orders" is already in use by a model. Choose a different name.');
      collisionError.code = 'NAME_COLLISION';
      const renameModelTab = jest.fn(() => {
        throw collisionError;
      });
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValue([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'orders' } });
      fireEvent.blur(input);
      expect(
        await screen.findByTestId('promote-row-model-orders_q-name-error')
      ).toHaveTextContent('already in use');
    });

    test('pressing Enter in the name field blurs it (committing the new name)', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist
        .mockResolvedValueOnce([row()])
        .mockResolvedValueOnce([row({ name: 'daily_orders' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      input.focus();
      fireEvent.change(input, { target: { value: 'daily_orders' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(renameModelTab).toHaveBeenCalledWith('orders_q', 'daily_orders'));
    });

    test('pressing Escape reverts the draft to the current name and clears any pending error', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValue([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'not a valid name!' } });
      fireEvent.blur(input);
      expect(await screen.findByTestId('promote-row-model-orders_q-name-error')).toBeInTheDocument();

      fireEvent.change(input, { target: { value: 'still typing' } });
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(input).toHaveValue('orders_q');
      expect(
        screen.queryByTestId('promote-row-model-orders_q-name-error')
      ).not.toBeInTheDocument();
      expect(renameModelTab).not.toHaveBeenCalled();
    });

    test('Escape in a name field resets only the draft — the modal stays open', async () => {
      buildPromoteChecklist.mockResolvedValue([row()]);
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.change(input, { target: { value: 'half typed' } });

      fireEvent.keyDown(input, { key: 'Escape' });

      expect(input).toHaveValue('orders_q');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('exploration-promote-modal')).toBeInTheDocument();
    });

    test('re-typing the exact same name on blur is a no-op — no rename call, no error', async () => {
      const renameModelTab = jest.fn();
      useStore.setState({ renameModelTab });
      buildPromoteChecklist.mockResolvedValue([row()]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      const input = await screen.findByTestId('promote-row-model-orders_q-name-input');
      fireEvent.blur(input);
      expect(renameModelTab).not.toHaveBeenCalled();
      expect(
        screen.queryByTestId('promote-row-model-orders_q-name-error')
      ).not.toBeInTheDocument();
    });

    test('a mix of new and "modified" rows shows the overwrite-explainer banner', async () => {
      buildPromoteChecklist.mockResolvedValue([
        row({ name: 'orders_q', status: 'modified' }),
        row({ tier: 'insight', type: 'insight', name: 'churn_by_cohort' }),
      ]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      expect(await screen.findByTestId('exploration-promote-update-notice')).toHaveTextContent(
        'overwrite the object of that name already in your project'
      );
    });

    test('an all-new checklist never shows the overwrite-explainer banner', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ status: 'new' })]);
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await screen.findByTestId('promote-row-model-orders_q');
      expect(screen.queryByTestId('exploration-promote-update-notice')).not.toBeInTheDocument();
    });
  });

  // --- Additional coverage from the parallel Wave-2 coverage-push builder
  // (origin/feature/explorer-workspace) — kept alongside the D11 naming-step
  // tests above per the merge instruction to keep both sides' coverage work
  // rather than let either set of assertions be silently dropped. Some
  // overlap with the tests above is expected and left as-is.

  // VIS-1068 — dashboard round-trip completion ("Place in <dashboard>").
  // (coverage-push): kept alongside the original describe block of the
  // same name above per the merge instruction to keep both sides' tests —
  // the title is disambiguated only so `jest/no-identical-title` doesn't
  // flag two sibling describes sharing a name; these tests are additive
  // coverage, not a rename of the earlier suite.
  describe('return_to / "Place in <dashboard>" (coverage-push)', () => {
    const seedReturnTo = (returnTo, extra = {}) => {
      useStore.setState({
        workspaceExplorations: {
          byId: { exp_1: { id: 'exp_1', returnTo } },
          order: ['exp_1'],
        },
        dashboards: [{ name: 'sales' }],
        openWorkspaceTab: jest.fn(),
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: true }),
        consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: true }),
        ...extra,
      });
    };

    const promoteChartResult = (extra = {}) => ({
      success: true,
      results: [{ type: 'chart', name: 'churn_chart', tier: 'chart', success: true, error: null }],
      reclassificationOffers: [],
      ...extra,
    });

    // ux-audit.md "post-promote offers never appear" finding (⚠
    // conflicts-with-e2e — promote-roundtrip #9): without a return_to
    // intent, the OLD offer stays absent, but the fix's fallback offer
    // (reusing the same placement plumbing) now appears instead — the
    // promote -> dashboard round-trip is never a dead end just because the
    // user didn't enter through the one narrow "+New Chart" path.
    test('no return_to-specific offer without a return_to on the exploration — the generic fallback offer appears instead', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(screen.queryByTestId('exploration-promote-return-to-offer')).not.toBeInTheDocument();
      const fallback = screen.getByTestId('exploration-promote-fallback-dashboard-offer');
      expect(fallback).toHaveTextContent('churn_chart');
    });

    test('closes on a clean success when a chart is promoted but no dashboards exist to place it in (VIS-1226)', async () => {
      seedReturnTo(null, { dashboards: [] });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      // No dashboards to offer and no field to jump to -> nothing to act on, so
      // the modal closes instead of lingering on a bare "Saved" receipt.
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('no fallback offer when no chart was promoted this run (even with no return_to)', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('the return_to-specific offer takes priority — the fallback never shows alongside it', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');
      expect(
        screen.queryByTestId('exploration-promote-fallback-dashboard-offer')
      ).not.toBeInTheDocument();
    });

    test('accepting the fallback offer places the chart in the chosen dashboard, navigates, and closes', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));

      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledWith(
          'sales',
          'churn_chart'
        )
      );
      await waitFor(() =>
        expect(useStore.getState().openWorkspaceTab).toHaveBeenCalledWith({
          id: 'dashboard:sales',
          type: 'dashboard',
          name: 'sales',
        })
      );
      expect(onClose).toHaveBeenCalled();
    });

    test('a fallback placement failure shows an inline error and does not close', async () => {
      seedReturnTo(null, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false, error: 'slot taken' }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-fallback-place-error')).toHaveTextContent(
          'slot taken'
        )
      );
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a fallback placement failure with no error message uses the generic fallback text', async () => {
      seedReturnTo(null, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false }), // no `error` key
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-fallback-place-error')).toHaveTextContent(
          'Could not place the chart in the dashboard'
        )
      );
    });

    // The fallback "Add" button's own disabled attribute only checks
    // `fallbackPlacing || !fallbackDashboardName` — not whether
    // `placeChartInDashboardSlot` itself exists — so a click can still land
    // when the store never wired that action up, exercising the handler's
    // own defensive guard rather than the DOM's disabled state.
    test('clicking the fallback Add button when placeChartInDashboardSlot is missing from the store is a safe no-op', async () => {
      seedReturnTo(null, { placeChartInDashboardSlot: undefined });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      expect(() =>
        fireEvent.click(screen.getByTestId('exploration-promote-fallback-place'))
      ).not.toThrow();
      expect(screen.queryByTestId('exploration-promote-fallback-place-error')).not.toBeInTheDocument();
    });

    test('no offer when return_to is set but no chart was promoted this run', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-success');
      expect(screen.queryByTestId('exploration-promote-return-to-offer')).not.toBeInTheDocument();
    });

    test('accepting places the chart, consumes return_to, navigates to the dashboard tab, and closes', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-return-to-offer');
      expect(offer).toHaveTextContent('churn_chart');
      expect(offer).toHaveTextContent('sales');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledWith(
          'sales',
          'churn_chart',
          'r1-i1'
        )
      );
      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledWith('exp_1')
      );
      await waitFor(() =>
        expect(useStore.getState().openWorkspaceTab).toHaveBeenCalledWith({
          id: 'dashboard:sales',
          type: 'dashboard',
          name: 'sales',
        })
      );
      expect(onClose).toHaveBeenCalled();
    });

    test('declining consumes return_to (explicit choice), does not place or navigate, and does not close', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledWith('exp_1')
      );
      expect(useStore.getState().placeChartInDashboardSlot).not.toHaveBeenCalled();
      expect(useStore.getState().openWorkspaceTab).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    test('a return_to whose dashboard no longer exists renders the offer DISABLED with a tooltip', async () => {
      seedReturnTo({ dashboard: 'deleted-dashboard' }, { dashboards: [{ name: 'sales' }] });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const placeButton = await screen.findByTestId('exploration-promote-place-in-dashboard');
      expect(placeButton).toBeDisabled();
      expect(placeButton).toHaveAttribute('title', '"deleted-dashboard" no longer exists');
      // Still consumable via decline even though placement is disabled.
      expect(screen.getByTestId('exploration-promote-decline-placement')).toBeEnabled();
    });

    // P5-D2 — the offer must key on the CHART row's own success, never on
    // whether every selected row promoted (a sibling model/metric failing is
    // "normal" partial promotion, per handlePromote's own docstring).
    test('a partial-failure promote that includes a successfully-promoted chart still renders the Place-in-dashboard offer', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'chart', type: 'chart', name: 'churn_chart' }),
        row({ name: 'flaky' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: false,
          results: [
            { type: 'chart', name: 'churn_chart', success: true, error: null },
            { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-return-to-offer');
      expect(offer).toHaveTextContent('churn_chart');
      // The error for the sibling failure coexists, not either/or.
      expect(screen.getByTestId('exploration-promote-error')).toHaveTextContent('server rejected it');
    });

    // P5-D5 — declining is no longer a bare fire-and-forget: a failed
    // consume-return-to must surface an error and keep the button re-clickable
    // rather than silently letting the offer resurface with no feedback.
    test('a failed decline surfaces an inline error and leaves the offer re-declinable', async () => {
      seedReturnTo(
        { dashboard: 'sales' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false, error: 'network blip' }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-decline-error')).toHaveTextContent('network blip')
      );
      // The offer itself is still present (return_to was never actually
      // cleared server-side) and the decline button is re-clickable, not
      // stuck disabled.
      expect(screen.getByTestId('exploration-promote-return-to-offer')).toBeInTheDocument();
      expect(screen.getByTestId('exploration-promote-decline-placement')).toBeEnabled();
    });

    test('a failed decline with no error message uses the generic fallback text', async () => {
      seedReturnTo(
        { dashboard: 'sales' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false }) } // no `error` key
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-decline-placement'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-decline-error')).toHaveTextContent(
          'Could not dismiss the placement offer'
        )
      );
    });

    test('a placement failure shows an inline error and does not consume return_to or close', async () => {
      seedReturnTo({ dashboard: 'sales' }, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false, error: 'slot taken' }),
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent('slot taken')
      );
      expect(useStore.getState().consumeExplorationReturnTo).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    // Mirrors the fallback-path guard test above: the "Place in <dashboard>"
    // button's own `disabled` attribute doesn't check for
    // `placeChartInDashboardSlot` presence, so a click can still land and
    // exercise the handler's own defensive guard when the store never wired
    // that action up.
    test('clicking Place-in-dashboard when placeChartInDashboardSlot is missing from the store is a safe no-op', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' }, { placeChartInDashboardSlot: undefined });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      expect(() =>
        fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'))
      ).not.toThrow();
      expect(screen.queryByTestId('exploration-promote-place-error')).not.toBeInTheDocument();
      expect(useStore.getState().consumeExplorationReturnTo).not.toHaveBeenCalled();
    });

    // The fallback offer's dashboard <Select> defaults to `dashboards[0]?.name`
    // — a dashboard entry with no `name` at all must fall back to an empty
    // string rather than rendering `undefined`.
    test('defaults the fallback dashboard select to an empty string when the first dashboard has no name', async () => {
      seedReturnTo(null, { dashboards: [{}] }); // no `name` key at all
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      const offer = await screen.findByTestId('exploration-promote-fallback-dashboard-offer');
      // The "Add" button requires a non-empty fallbackDashboardName — with no
      // name to default to, it stays disabled rather than crashing.
      expect(screen.getByTestId('exploration-promote-fallback-place')).toBeDisabled();
      expect(offer).toBeInTheDocument();
    });

    test('a placement failure with no error message uses the generic fallback text', async () => {
      seedReturnTo({ dashboard: 'sales' }, {
        placeChartInDashboardSlot: jest.fn().mockResolvedValue({ success: false }), // no `error` key
      });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent(
          'Could not place the chart in the dashboard'
        )
      );
    });

    test('a consume-return-to failure with no error message uses the generic fallback text', async () => {
      seedReturnTo(
        { dashboard: 'sales', slot: 'r1-i1' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false }) } // no `error` key
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent(
          'Chart placed, but could not clear the placement prompt — try again.'
        )
      );
    });

    // P6-D10 (e2e-gap-review.md "Phase 6 delta pass") — the ACCEPT path
    // (unlike decline, P5-D5) never checked consumeExplorationReturnTo's
    // `{success: false}` return. A consume failure after a successful
    // placement must surface an error and NOT navigate/close — closing here
    // would hide that `return_to` is still persisted, letting the offer
    // resurface on a later promote and risk a duplicate dashboard slot.
    test('a consume-return-to failure AFTER a successful placement surfaces an error and does not navigate or close', async () => {
      seedReturnTo(
        { dashboard: 'sales', slot: 'r1-i1' },
        { consumeExplorationReturnTo: jest.fn().mockResolvedValue({ success: false, error: 'write conflict' }) }
      );
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      fireEvent.click(screen.getByTestId('exploration-promote-place-in-dashboard'));

      // The chart WAS placed — that call still fires and succeeds.
      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledTimes(1)
      );
      await waitFor(() =>
        expect(screen.getByTestId('exploration-promote-place-error')).toHaveTextContent(
          'write conflict'
        )
      );
      expect(useStore.getState().openWorkspaceTab).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    // P5-D4 — a real double-click can dispatch both events before React
    // re-renders the button `disabled`; the synchronous `placingRef` guard
    // must stop the second call regardless (mirrors ExplorationPane's
    // `duplicatingRef`, VIS-1084/VIS-1086).
    test('rapid double-click on Place-in-dashboard fires exactly one placement', async () => {
      seedReturnTo({ dashboard: 'sales', slot: 'r1-i1' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      const button = screen.getByTestId('exploration-promote-place-in-dashboard');
      // Both clicks MUST land inside the same `act()` — two separate
      // `fireEvent.click()` calls each flush a render in between, so by the
      // second call the button's own `disabled={placing}` attribute has
      // already been patched into the DOM and jsdom itself swallows the
      // click. Firing both before React ever gets to re-render is what
      // actually exercises the synchronous `placingRef` guard (the real
      // double-click race it defends against — see the P5-D4 docstring).
      // Both clicks must be batched into ONE act() on purpose: two separate
      // fireEvent.click() calls each flush a render in between, so by the
      // second call the button's own disabled attribute is already patched
      // into the DOM and jsdom swallows the click — that would test the
      // DOM's disabled gating, not the synchronous ref guard this test
      // targets.
      // eslint-disable-next-line testing-library/no-unnecessary-act
      act(() => {
        fireEvent.click(button);
        fireEvent.click(button);
      });

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledTimes(1)
      );
      expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledTimes(1);
    });

    // P6-D11 (e2e-gap-review.md "Phase 6 delta pass") — handleDeclinePlacement
    // was made async in the same P5-D5 pass that added `placingRef` to the
    // adjacent "Place" button, but never got its own in-flight guard. Mirrors
    // the double-click test above for the decline button.
    test('rapid double-click on Not-now fires exactly one consume call', async () => {
      seedReturnTo({ dashboard: 'sales' });
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-return-to-offer');

      const button = screen.getByTestId('exploration-promote-decline-placement');
      // Same reasoning as the accept-path double-click test above: both
      // clicks must land in one `act()` so the second one hits the
      // synchronous `decliningRef` guard instead of a DOM already patched
      // to `disabled`.
      // Both clicks must be batched into ONE act() on purpose: two separate
      // fireEvent.click() calls each flush a render in between, so by the
      // second call the button's own disabled attribute is already patched
      // into the DOM and jsdom swallows the click — that would test the
      // DOM's disabled gating, not the synchronous ref guard this test
      // targets.
      // eslint-disable-next-line testing-library/no-unnecessary-act
      act(() => {
        fireEvent.click(button);
        fireEvent.click(button);
      });

      await waitFor(() =>
        expect(useStore.getState().consumeExplorationReturnTo).toHaveBeenCalledTimes(1)
      );
    });

    // Mirrors the two double-click tests above for the FALLBACK (no
    // return_to) "Add to <dashboard>" placement path — its own
    // `fallbackPlacingRef` guard had no dedicated regression test at all.
    test('rapid double-click on the fallback Add button fires exactly one placement', async () => {
      seedReturnTo(null);
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'chart', type: 'chart', name: 'churn_chart' })]);
      useStore.setState({ promoteExploration: jest.fn().mockResolvedValue(promoteChartResult()) });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      await screen.findByTestId('exploration-promote-fallback-dashboard-offer');

      const button = screen.getByTestId('exploration-promote-fallback-place');
      // Both clicks must be batched into ONE act() on purpose: two separate
      // fireEvent.click() calls each flush a render in between, so by the
      // second call the button's own disabled attribute is already patched
      // into the DOM and jsdom swallows the click — that would test the
      // DOM's disabled gating, not the synchronous ref guard this test
      // targets.
      // eslint-disable-next-line testing-library/no-unnecessary-act
      act(() => {
        fireEvent.click(button);
        fireEvent.click(button);
      });

      await waitFor(() =>
        expect(useStore.getState().placeChartInDashboardSlot).toHaveBeenCalledTimes(1)
      );
    });
  });

  // VIS-1069 — Semantic Layer reciprocal ("View in Semantic Layer").
  // (coverage-push): kept alongside the original describe block of the
  // same name above per the merge instruction to keep both sides' tests —
  // the title is disambiguated only so `jest/no-identical-title` doesn't
  // flag two sibling describes sharing a name; these tests are additive
  // coverage, not a rename of the earlier suite.
  describe('View in Semantic Layer (coverage-push)', () => {
    const promoteFieldResult = (extra = {}) => ({
      success: true,
      results: [{ type: 'metric', name: 'churn_rate', tier: 'field', success: true, error: null }],
      reclassificationOffers: [],
      ...extra,
    });

    // ux-audit.md "post-promote offers never appear" finding
    // (⚠ conflicts-with-e2e — promote-roundtrip #9): a MODEL is exactly as
    // semantic-layer-visible as a metric/dimension (same ERD), so promoting
    // one — the single most common promote-roundtrip outcome — now offers
    // this too. This is the fix; see the too-narrow-condition note on
    // `promotedField` in the component.
    test('promoting a model (the common case — no metric/dimension involved) also offers "View in Semantic Layer"', async () => {
      buildPromoteChecklist.mockResolvedValue([row()]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'model', name: 'orders_q', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('orders_q');
    });

    test('closes on a clean success when only an insight (no model/metric/dimension/chart) was promoted (VIS-1226)', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'insight', type: 'insight', name: 'my_insight' })]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [{ type: 'insight', name: 'my_insight', success: true, error: null }],
          reclassificationOffers: [],
        }),
      });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));
      // Nothing to act on -> closes like every other modal (VIS-1226).
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        screen.queryByTestId('exploration-promote-semantic-layer-offer')
      ).not.toBeInTheDocument();
    });

    // P5-D2 — same offer-keys-on-row-success fix as the dashboard offer above.
    test('a partial-failure promote that includes a successfully-promoted field still renders the View-in-Semantic-Layer offer', async () => {
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'field', type: 'metric', name: 'churn_rate' }),
        row({ name: 'flaky' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: false,
          results: [
            { type: 'metric', name: 'churn_rate', success: true, error: null },
            { type: 'model', name: 'flaky', success: false, error: 'server rejected it' },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');
      expect(screen.getByTestId('exploration-promote-error')).toHaveTextContent('server rejected it');
    });

    test('a run that publishes BOTH a model and a metric names the METRIC, not the dependency-ordered model', async () => {
      // Composed-gate regression: promote results are dependency-ordered, so a
      // metric's own model is always first. A plain `find()` over "metric,
      // dimension, or model" therefore named the incidental model rather than
      // the field the user just built.
      buildPromoteChecklist.mockResolvedValue([
        row({ tier: 'model', type: 'model', name: 'orders_q' }),
        row({ tier: 'field', type: 'metric', name: 'churn_rate' }),
      ]);
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue({
          success: true,
          results: [
            { type: 'model', name: 'orders_q', success: true, error: null },
            { type: 'metric', name: 'churn_rate', success: true, error: null },
          ],
          reclassificationOffers: [],
        }),
      });
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={jest.fn()} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');
      expect(offer).not.toHaveTextContent('orders_q');
    });

    test('promoting a metric offers "View in Semantic Layer"; accepting sets the focus intent, opens the tab, and closes', async () => {
      buildPromoteChecklist.mockResolvedValue([row({ tier: 'field', type: 'metric', name: 'churn_rate' })]);
      const setWorkspaceSemanticLayerFocusIntent = jest.fn();
      const openWorkspaceTab = jest.fn();
      useStore.setState({
        promoteExploration: jest.fn().mockResolvedValue(promoteFieldResult()),
        setWorkspaceSemanticLayerFocusIntent,
        openWorkspaceTab,
      });
      const onClose = jest.fn();
      render(<ExplorationPromoteModal explorationId="exp_1" onClose={onClose} />);
      await waitFor(() => expect(screen.getByTestId('exploration-promote-submit')).toBeEnabled());
      fireEvent.click(screen.getByTestId('exploration-promote-submit'));

      const offer = await screen.findByTestId('exploration-promote-semantic-layer-offer');
      expect(offer).toHaveTextContent('churn_rate');

      fireEvent.click(screen.getByTestId('exploration-promote-view-in-semantic-layer'));

      expect(setWorkspaceSemanticLayerFocusIntent).toHaveBeenCalledWith({
        objectKey: 'metric:churn_rate',
      });
      expect(openWorkspaceTab).toHaveBeenCalledWith({
        id: 'semantic-layer:semantic-layer',
        type: 'semantic-layer',
        name: 'semantic-layer',
      });
      expect(onClose).toHaveBeenCalled();
    });
  });
});
