/* eslint-disable no-template-curly-in-string -- test fixtures use literal Visivo `${ref(...)}` strings */
/**
 * Workspace store slice — tab management (VIS-775 / Track B B2).
 *
 * The slice is consumed by the Workspace shell to drive tab state. These
 * tests pin the open/switch/close + dirty-flag behaviour so VIS-O1's
 * subsequent multi-tab work has a stable contract to build on.
 */
import { act } from '@testing-library/react';
import useStore from './store';
import { setWorkspaceTelemetryListener } from '../components/views/workspace/telemetry';

const reset = () => {
  act(() => {
    useStore.setState({
      workspaceTabs: [],
      workspaceActiveTabId: null,
      workspaceActiveObject: null,
      workspaceActiveView: 'project',
      workspacePendingCloseTabId: null,
      workspaceUrlNavigate: null,
      workspaceUrlBase: '/workspace',
      workspaceLeftCollapsed: false,
      workspaceRightCollapsed: false,
      workspaceRightTab: 'edit',
      workspaceLens: 'preview',
      // VIS-1108: the GC below can consult the LIVE legacy explorerStore
      // working-state (not just the persisted `record.draft`) when the
      // closing tab is the active one — reset it to the same empty defaults
      // `explorerStore.js` itself starts with so no earlier test's typed
      // state can leak into a later test's GC assertions.
      explorerModelTabs: [],
      explorerModelStates: {},
      explorerChartName: null,
      explorerChartLayout: {},
      explorerChartInsightNames: [],
      explorerInsightStates: {},
    });
  });
};

describe('workspace store slice', () => {
  beforeEach(reset);

  test('openWorkspaceTab adds a new tab and focuses it', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({
        type: 'dashboard',
        name: 'simple-dashboard',
      });
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(1);
    expect(s.workspaceTabs[0].id).toBe('dashboard:simple-dashboard');
    expect(s.workspaceActiveTabId).toBe('dashboard:simple-dashboard');
  });

  test('openWorkspaceTab routes the active selection through the registered URL navigator AND activates immediately (VIS-1050 gate)', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    // It navigates to the tab's URL (shareable links / Back-button history /
    // reload still read the URL as the source of truth) AND activates in the
    // store IMMEDIATELY — it does NOT wait for the separate URL→store sync
    // effect (Workspace.jsx), which is racy: `closeWorkspaceTab` also writes
    // the store directly and separately navigates, so the store and the URL
    // are independently-updating signals with no ordering guarantee between
    // them (VIS-1050 gate: closing then reopening the SAME document could
    // leave the effect's "already synced" memory matching the reopen even
    // though the store no longer had the tab, hanging the reopen forever).
    expect(nav).toHaveBeenCalledWith('/workspace?edit=chart%3Arevenue');
    expect(useStore.getState().workspaceActiveTabId).toBe('chart:revenue');
    // The id is still returned synchronously for callers that need it.
    let id;
    act(() => {
      id = useStore.getState().openWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    expect(id).toBe('chart:revenue');
  });

  test('tab navigation carries the registered mount base (host prefix)', () => {
    const nav = jest.fn();
    act(() => {
      // A host that mounts the viewer under a prefix registers its own base.
      useStore.getState().registerWorkspaceUrlBase('/acme/main/proj/workspace');
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    expect(nav).toHaveBeenCalledWith('/acme/main/proj/workspace?edit=chart%3Arevenue');
  });

  test('registerWorkspaceUrlBase falls back to the root base when cleared', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().registerWorkspaceUrlBase(null);
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
    });
    expect(nav).toHaveBeenCalledWith('/workspace/dashboard/d1');
  });

  test('activateWorkspaceTab is the URL→store write — it sets active without navigating', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().activateWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    expect(nav).not.toHaveBeenCalled();
    expect(useStore.getState().workspaceActiveTabId).toBe('chart:revenue');
  });

  test('activateWorkspaceTab delegates to activateWorkspaceView for a view-typed payload', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().activateWorkspaceTab({ type: 'explorer', name: 'explorer' });
    });
    const s = useStore.getState();
    expect(s.workspaceActiveView).toBe('explorer');
    // Delegating to activateWorkspaceView parks the document tab (per its own
    // contract) rather than leaving the dashboard tab active.
    expect(s.workspaceActiveTabId).toBeNull();
  });

  test('switchWorkspaceTab routes the URL via workspaceUrlNavigate when one is registered', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'revenue' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().switchWorkspaceTab('dashboard:d1');
    });
    expect(nav).toHaveBeenCalledWith('/workspace/dashboard/d1');
    expect(useStore.getState().workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('closeWorkspaceTab routes the URL to the newly-focused tab via workspaceUrlNavigate when one is registered', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'revenue' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().closeWorkspaceTab('chart:revenue');
    });
    expect(nav).toHaveBeenCalledWith('/workspace/dashboard/d1');
  });

  // activateWorkspaceTab is the URL→store write called directly by
  // useWorkspaceUrlSync for a deep link / browser back-forward — a
  // VIEW-typed payload (a stale `?edit=project:...`-shaped URL, or a legacy
  // persisted record) must delegate to activateWorkspaceView exactly like
  // openWorkspaceTab does, not create a bogus tab record.
  test('activateWorkspaceTab with a VIEW-typed payload delegates to activateWorkspaceView and returns null', () => {
    let returned;
    act(() => {
      returned = useStore.getState().activateWorkspaceTab({
        type: 'semantic-layer',
        name: 'semantic-layer',
      });
    });
    expect(returned).toBeNull();
    const s = useStore.getState();
    expect(s.workspaceActiveView).toBe('semantic-layer');
    expect(s.workspaceTabs).toHaveLength(0);
    expect(s.workspaceActiveTabId).toBeNull();
  });

  test('openWorkspaceTab rejects bad input (missing type/name)', () => {
    let returned;
    act(() => {
      returned = useStore.getState().openWorkspaceTab({ type: 'chart' });
    });
    expect(returned).toBeNull();
    act(() => {
      returned = useStore.getState().openWorkspaceTab(null);
    });
    expect(returned).toBeNull();
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
  });

  test('activateWorkspaceTab rejects bad input (missing type/name)', () => {
    let returned;
    act(() => {
      returned = useStore.getState().activateWorkspaceTab({ type: 'chart' });
    });
    expect(returned).toBeNull();
    act(() => {
      returned = useStore.getState().activateWorkspaceTab(null);
    });
    expect(returned).toBeNull();
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
  });

  test('restoreWorkspaceTabs is a no-op for a non-array payload (defensive fallback)', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'keep-me' });
      useStore.getState().restoreWorkspaceTabs(null);
      useStore.getState().restoreWorkspaceTabs('not-an-array');
    });
    // The existing tab set is untouched — restoreWorkspaceTabs never ran.
    expect(useStore.getState().workspaceTabs.map(t => t.id)).toEqual(['chart:keep-me']);
  });

  test('restoreWorkspaceTabs replaces the strip without focusing (dedupe + sanitize)', () => {
    act(() => {
      useStore.getState().restoreWorkspaceTabs([
        { type: 'chart', name: 'a' },
        { id: 'chart:a', type: 'chart', name: 'a' }, // duplicate id → dropped
        { type: 'model', name: 'm', dirty: true }, // dirty is not restored
        { type: 'bad' }, // missing name → dropped
        null, // junk → dropped
      ]);
    });
    const s = useStore.getState();
    expect(s.workspaceTabs.map(t => t.id)).toEqual(['chart:a', 'model:m']);
    expect(s.workspaceActiveTabId).toBeNull(); // restore never focuses
    expect(s.workspaceTabs.find(t => t.id === 'model:m').dirty).toBe(false);
  });

  test('openWorkspaceTab re-focuses an existing tab without duplicating it', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({
        type: 'dashboard',
        name: 'simple-dashboard',
      });
      useStore.getState().openWorkspaceTab({
        type: 'chart',
        name: 'revenue_chart',
      });
      useStore.getState().openWorkspaceTab({
        type: 'dashboard',
        name: 'simple-dashboard',
      });
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(2);
    expect(s.workspaceActiveTabId).toBe('dashboard:simple-dashboard');
  });

  // Background open (VIS-811 / Track O O-2) ---------------------------------

  test('openWorkspaceTabBackground adds a tab WITHOUT focusing it', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'c1' });
    });
    const s = useStore.getState();
    expect(s.workspaceTabs.map((t) => t.id)).toEqual(['dashboard:d1', 'chart:c1']);
    // Focus and the active-object mirror are untouched.
    expect(s.workspaceActiveTabId).toBe('dashboard:d1');
    expect(s.workspaceActiveObject).toEqual({ type: 'dashboard', name: 'd1' });
  });

  test('openWorkspaceTabBackground works with no tabs open (adds without activating)', () => {
    let returned;
    act(() => {
      returned = useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'c1' });
    });
    const s = useStore.getState();
    expect(returned).toBe('chart:c1');
    expect(s.workspaceTabs).toHaveLength(1);
    expect(s.workspaceActiveTabId).toBeNull();
  });

  test('openWorkspaceTabBackground is a no-op when the tab already exists', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
    });
    let returned;
    act(() => {
      returned = useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'c1' });
    });
    const s = useStore.getState();
    expect(returned).toBe('chart:c1');
    expect(s.workspaceTabs).toHaveLength(2);
    // Existing tab keeps its position; focus untouched.
    expect(s.workspaceTabs[0].id).toBe('chart:c1');
    expect(s.workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('openWorkspaceTabBackground rejects bad input', () => {
    let returned;
    act(() => {
      returned = useStore.getState().openWorkspaceTabBackground({ type: 'chart' });
    });
    expect(returned).toBeNull();
    act(() => {
      returned = useStore.getState().openWorkspaceTabBackground(null);
    });
    expect(returned).toBeNull();
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
  });

  test('switchWorkspaceTab focuses an existing tab; no-op for unknown ids', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().switchWorkspaceTab('dashboard:d1');
    });
    expect(useStore.getState().workspaceActiveTabId).toBe('dashboard:d1');

    act(() => {
      useStore.getState().switchWorkspaceTab('dashboard:does-not-exist');
    });
    // unchanged
    expect(useStore.getState().workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('switchWorkspaceTab routes the URL through the registered navigator (Back button + single loop)', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().switchWorkspaceTab('dashboard:d1');
    });
    expect(nav).toHaveBeenCalledWith('/workspace/dashboard/d1');
    expect(useStore.getState().workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('closeWorkspaceTab removes the tab and reassigns focus when the active tab closes', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd3' });
      // d3 is now active.
      useStore.getState().closeWorkspaceTab('dashboard:d3');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs.map((t) => t.id)).toEqual([
      'dashboard:d1',
      'dashboard:d2',
    ]);
    // Focus shifts left to d2.
    expect(s.workspaceActiveTabId).toBe('dashboard:d2');
  });

  test('closeWorkspaceTab leaves focus alone when closing a non-active tab', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().switchWorkspaceTab('dashboard:d1');
      useStore.getState().closeWorkspaceTab('dashboard:d2');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs.map((t) => t.id)).toEqual(['dashboard:d1']);
    expect(s.workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('closeWorkspaceTab with a registered navigator routes the URL to the newly-focused remaining tab', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().closeWorkspaceTab('dashboard:d2');
    });
    // d1 (the remaining tab) takes over the center — the URL follows it.
    expect(nav).toHaveBeenCalledWith('/workspace/dashboard/d1');
    expect(useStore.getState().workspaceActiveTabId).toBe('dashboard:d1');
  });

  test('closeWorkspaceTab with a registered navigator routes the URL to the owning VIEW when no tab remains', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().closeWorkspaceTab('dashboard:d1');
    });
    // No tab remains — the URL must not dangle on the closed tab's `?edit=`/
    // dashboard path; it routes to the destination that now owns the center.
    expect(nav).toHaveBeenCalledWith('/workspace');
    expect(useStore.getState().workspaceActiveTabId).toBeNull();
  });

  test('closeWorkspaceTab of a non-active tab never touches the URL, even with a navigator registered', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().switchWorkspaceTab('dashboard:d1');
      nav.mockClear();
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().closeWorkspaceTab('dashboard:d2');
    });
    expect(nav).not.toHaveBeenCalled();
  });

  test('closing the last tab clears the active id', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().closeWorkspaceTab('dashboard:d1');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(0);
    expect(s.workspaceActiveTabId).toBeNull();
  });

  // Phase 6c-T5 (ux-audit.md Lifecycle findings, VIS-1102) — GC an untouched
  // seeded exploration when its tab closes ------------------------------
  describe('closeWorkspaceTab garbage-collects an untouched seeded exploration', () => {
    test('deletes the backend record when a seeded exploration with no meaningful content closes', () => {
      const deleteExploration = jest.fn().mockResolvedValue({ success: true });
      act(() => {
        useStore.setState({
          workspaceExplorations: {
            byId: {
              exp_1: {
                id: 'exp_1',
                name: 'local-duckdb exploration',
                seededFrom: { type: 'source', name: 'local-duckdb' },
                draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                promoted: [],
              },
            },
            order: ['exp_1'],
          },
          deleteExploration,
        });
        useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
        useStore.getState().closeWorkspaceTab('exploration:exp_1');
      });
      expect(deleteExploration).toHaveBeenCalledWith('exp_1');
    });

    test('does NOT delete a seeded exploration that has real content', () => {
      const deleteExploration = jest.fn().mockResolvedValue({ success: true });
      act(() => {
        useStore.setState({
          workspaceExplorations: {
            byId: {
              exp_1: {
                id: 'exp_1',
                name: 'local-duckdb exploration',
                seededFrom: { type: 'source', name: 'local-duckdb' },
                draft: {
                  queries: [],
                  insights: [],
                  chart: null,
                  computedColumns: [],
                  legacyState: {
                    modelStates: { query_1: { sql: 'SELECT * FROM t' } },
                    insightStates: {},
                    chartLayout: {},
                  },
                },
                promoted: [],
              },
            },
            order: ['exp_1'],
          },
          deleteExploration,
        });
        useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
        useStore.getState().closeWorkspaceTab('exploration:exp_1');
      });
      expect(deleteExploration).not.toHaveBeenCalled();
    });

    test('does NOT delete a blank "+ New exploration" record (no seededFrom), even with an empty draft', () => {
      const deleteExploration = jest.fn().mockResolvedValue({ success: true });
      act(() => {
        useStore.setState({
          workspaceExplorations: {
            byId: {
              exp_1: {
                id: 'exp_1',
                name: 'Exploration 2',
                seededFrom: null,
                draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                promoted: [],
              },
            },
            order: ['exp_1'],
          },
          deleteExploration,
        });
        useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
        useStore.getState().closeWorkspaceTab('exploration:exp_1');
      });
      expect(deleteExploration).not.toHaveBeenCalled();
    });

    test('does NOT delete a seeded exploration that has already been promoted', () => {
      const deleteExploration = jest.fn().mockResolvedValue({ success: true });
      act(() => {
        useStore.setState({
          workspaceExplorations: {
            byId: {
              exp_1: {
                id: 'exp_1',
                name: 'local-duckdb exploration',
                seededFrom: { type: 'source', name: 'local-duckdb' },
                draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                promoted: [{ type: 'model', name: 'query_1' }],
              },
            },
            order: ['exp_1'],
          },
          deleteExploration,
        });
        useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
        useStore.getState().closeWorkspaceTab('exploration:exp_1');
      });
      expect(deleteExploration).not.toHaveBeenCalled();
    });

    test('closing a non-exploration tab never touches deleteExploration', () => {
      const deleteExploration = jest.fn();
      act(() => {
        useStore.setState({ deleteExploration });
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
        useStore.getState().closeWorkspaceTab('dashboard:d1');
      });
      expect(deleteExploration).not.toHaveBeenCalled();
    });

    // VIS-1108 (URGENT, DATA LOSS): typing then closing an ephemeral tab
    // within the ExplorationPane's ~600ms live-sync debounce used to delete
    // BOTH the record and the typed edit — the GC above read
    // `workspaceExplorations.byId[id].draft`, but a just-typed edit lives
    // ONLY in the legacy `explorerStore.js` working-state until that
    // debounce pushes it into the store draft via `updateExplorationDraft`.
    // The GC runs SYNCHRONOUSLY inside `closeWorkspaceTab`, ahead of
    // `ExplorationPane`'s own deactivate-flush cleanup (a React effect
    // cleanup, which only runs after this commit) — so the stale, still-
    // blank draft always "won" and the record was deleted out from under the
    // very edit the user just typed.
    describe('VIS-1108 — the GC must consult the LIVE legacy working-state, not a store draft known to lag', () => {
      test('does NOT delete a seeded exploration whose backend draft is still blank but the LIVE legacy state has just-typed SQL (fast close-after-type)', () => {
        const deleteExploration = jest.fn().mockResolvedValue({ success: true });
        act(() => {
          useStore.setState({
            workspaceExplorations: {
              byId: {
                exp_1: {
                  id: 'exp_1',
                  name: 'local-duckdb exploration',
                  seededFrom: { type: 'source', name: 'local-duckdb' },
                  // The PERSISTED draft is still the blank seed — exactly
                  // what it looks like before ExplorationPane's ~600ms
                  // live-sync debounce has ever fired.
                  draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                  promoted: [],
                },
              },
              order: ['exp_1'],
            },
            deleteExploration,
            // The legacy explorerStore working-state IS hot for this
            // exploration (ExplorationPane's restore-on-activate put it
            // there) — this is what the user just typed, sitting only in
            // memory, not yet flushed into the record's draft above.
            explorerModelTabs: ['query_1'],
            explorerModelStates: {
              query_1: {
                sql: 'SELECT * FROM orders',
                sourceName: 'local-duckdb',
                sourceEdited: false,
                computedColumns: [],
                isNew: true,
              },
            },
          });
          useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
          useStore.getState().closeWorkspaceTab('exploration:exp_1');
        });
        // THE BUG: this used to fire unconditionally — the GC trusted the
        // still-blank persisted draft and deleted the record, silently
        // destroying the typed SQL along with it.
        expect(deleteExploration).not.toHaveBeenCalled();
      });

      test('still deletes when BOTH the persisted draft AND the live legacy state genuinely have no content (no regression on the untouched-browse GC)', () => {
        const deleteExploration = jest.fn().mockResolvedValue({ success: true });
        act(() => {
          useStore.setState({
            workspaceExplorations: {
              byId: {
                exp_1: {
                  id: 'exp_1',
                  name: 'local-duckdb exploration',
                  seededFrom: { type: 'source', name: 'local-duckdb' },
                  draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                  promoted: [],
                },
              },
              order: ['exp_1'],
            },
            deleteExploration,
            // Live legacy state mirrors the untouched seed exactly — no SQL
            // ever typed.
            explorerModelTabs: ['query_1'],
            explorerModelStates: {
              query_1: {
                sql: '',
                sourceName: 'local-duckdb',
                sourceEdited: false,
                computedColumns: [],
                isNew: true,
              },
            },
          });
          useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
          useStore.getState().closeWorkspaceTab('exploration:exp_1');
        });
        expect(deleteExploration).toHaveBeenCalledWith('exp_1');
      });

      test('a background (non-active) tab close never borrows the CURRENTLY active tab’s live legacy state as its own', () => {
        const deleteExploration = jest.fn().mockResolvedValue({ success: true });
        act(() => {
          useStore.setState({
            workspaceExplorations: {
              byId: {
                exp_1: {
                  id: 'exp_1',
                  name: 'local-duckdb exploration',
                  seededFrom: { type: 'source', name: 'local-duckdb' },
                  draft: { queries: [], insights: [], chart: null, computedColumns: [] },
                  promoted: [],
                },
              },
              order: ['exp_1'],
            },
            deleteExploration,
          });
          // exp_1's tab is opened, then a DIFFERENT tab is opened and
          // becomes active — exp_1 is now parked in the background, not hot.
          useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_1' });
          useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
          // The legacy store is now hot for something else entirely (real
          // typed SQL belongs to whatever the ACTIVE tab is, never exp_1,
          // which was parked before this state existed) — the GC must not
          // misattribute it to exp_1 just because the fields happen to be
          // set.
          useStore.setState({
            explorerModelTabs: ['some_other_model'],
            explorerModelStates: {
              some_other_model: { sql: 'SELECT 1', sourceName: 'local-duckdb', isNew: true, computedColumns: [] },
            },
          });
          useStore.getState().closeWorkspaceTab('exploration:exp_1');
        });
        expect(deleteExploration).toHaveBeenCalledWith('exp_1');
      });
    });
  });

  // Dirty-close guard (VIS-812 / Track O O-3) --------------------------------

  test('requestCloseWorkspaceTab closes a CLEAN tab immediately', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().requestCloseWorkspaceTab('dashboard:d1');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(0);
    expect(s.workspacePendingCloseTabId).toBeNull();
  });

  test('requestCloseWorkspaceTab parks a DIRTY tab for confirmation instead of closing', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().setWorkspaceTabDirty('dashboard:d1', true);
      useStore.getState().requestCloseWorkspaceTab('dashboard:d1');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(1);
    expect(s.workspacePendingCloseTabId).toBe('dashboard:d1');
  });

  test('requestCloseWorkspaceTab is a no-op for unknown ids', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().requestCloseWorkspaceTab('nope:nope');
    });
    const s = useStore.getState();
    expect(s.workspaceTabs).toHaveLength(1);
    expect(s.workspacePendingCloseTabId).toBeNull();
  });

  test('confirmCloseWorkspaceTab closes the parked tab and clears the pending id', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
      useStore.getState().confirmCloseWorkspaceTab();
    });
    const s = useStore.getState();
    expect(s.workspaceTabs.map((t) => t.id)).toEqual(['dashboard:d1']);
    expect(s.workspacePendingCloseTabId).toBeNull();
    // Focus fell back to the surviving tab.
    expect(s.workspaceActiveTabId).toBe('dashboard:d1');
  });

  // VIS-1081: "Close without saving" on a dirty EXPLORATION tab must actually
  // discard, not just close (an exploration autosaves in the background —
  // see workspaceExplorationsStore.js's discardExploration docstring).
  test('confirmCloseWorkspaceTab calls discardExploration for a dirty exploration tab, before closing it', () => {
    const discardExploration = jest.fn();
    act(() => {
      useStore.setState({ discardExploration });
      useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_a1' });
      useStore.getState().setWorkspaceTabDirty('exploration:exp_a1', true);
      useStore.getState().requestCloseWorkspaceTab('exploration:exp_a1');
      useStore.getState().confirmCloseWorkspaceTab();
    });
    expect(discardExploration).toHaveBeenCalledWith('exp_a1');
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
  });

  test('confirmCloseWorkspaceTab never calls discardExploration for a non-exploration tab', () => {
    const discardExploration = jest.fn();
    act(() => {
      useStore.setState({ discardExploration });
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
      useStore.getState().confirmCloseWorkspaceTab();
    });
    expect(discardExploration).not.toHaveBeenCalled();
  });

  test('confirmCloseWorkspaceTab still closes the tab even if discardExploration is missing/undefined', () => {
    act(() => {
      useStore.setState({ discardExploration: undefined });
      useStore.getState().openWorkspaceTab({ type: 'exploration', name: 'exp_a1' });
      useStore.getState().setWorkspaceTabDirty('exploration:exp_a1', true);
      useStore.getState().requestCloseWorkspaceTab('exploration:exp_a1');
      useStore.getState().confirmCloseWorkspaceTab();
    });
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
  });

  test('confirmCloseWorkspaceTab with nothing pending is a no-op', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().confirmCloseWorkspaceTab();
    });
    expect(useStore.getState().workspaceTabs).toHaveLength(1);
  });

  test('cancelCloseWorkspaceTab keeps the tab open (and still dirty)', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
      useStore.getState().cancelCloseWorkspaceTab();
    });
    const s = useStore.getState();
    expect(s.workspacePendingCloseTabId).toBeNull();
    expect(s.workspaceTabs).toHaveLength(1);
    expect(s.workspaceTabs[0].dirty).toBe(true);
  });

  test('closing a parked tab by another path clears the pending id', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
      // Force-close (e.g. some other surface) while the dialog is up.
      useStore.getState().closeWorkspaceTab('chart:c1');
    });
    expect(useStore.getState().workspacePendingCloseTabId).toBeNull();
  });

  // Cross-PR gap fix (#5, e2e-gap-review.md): navigating away (a different
  // tab, or a destination switch) while a tab-close confirmation is pending
  // must dismiss the dialog too — previously ONLY confirm/cancel/the closed
  // tab's own id-match guard ever cleared `workspacePendingCloseTabId`, so
  // it stayed parked and the dialog kept rendering over whatever the user
  // navigated to next.
  test('activating a DIFFERENT tab while a close is pending clears the pending id (dialog does not orphan over the new tab)', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
    });
    expect(useStore.getState().workspacePendingCloseTabId).toBe('chart:c1');
    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'dashboard', name: 'd1' });
    });
    const s = useStore.getState();
    expect(s.workspacePendingCloseTabId).toBeNull();
    // The pending tab itself is untouched (still open, still dirty) — only
    // the confirmation dialog's pending state is dismissed, not the tab.
    expect(s.workspaceTabs.map((t) => t.id)).toContain('chart:c1');
  });

  test('activating a view (destination switch) while a close is pending clears the pending id', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      useStore.getState().setWorkspaceTabDirty('chart:c1', true);
      useStore.getState().requestCloseWorkspaceTab('chart:c1');
    });
    expect(useStore.getState().workspacePendingCloseTabId).toBe('chart:c1');
    act(() => {
      useStore.getState().activateWorkspaceView('semantic-layer');
    });
    expect(useStore.getState().workspacePendingCloseTabId).toBeNull();
  });

  test('setWorkspaceTabDirty toggles the dirty flag without touching others', () => {
    act(() => {
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd2' });
      useStore.getState().setWorkspaceTabDirty('dashboard:d2', true);
    });
    const tabs = useStore.getState().workspaceTabs;
    expect(tabs.find((t) => t.id === 'dashboard:d1').dirty).toBe(false);
    expect(tabs.find((t) => t.id === 'dashboard:d2').dirty).toBe(true);
  });

  test('rail collapse toggles flip independently', () => {
    act(() => {
      useStore.getState().toggleWorkspaceLeftCollapsed();
    });
    expect(useStore.getState().workspaceLeftCollapsed).toBe(true);
    expect(useStore.getState().workspaceRightCollapsed).toBe(false);
    act(() => {
      useStore.getState().toggleWorkspaceRightCollapsed();
    });
    expect(useStore.getState().workspaceRightCollapsed).toBe(true);
  });

  // 6c-T2 responsive shell (BLOCKER at 1100px): applyWorkspaceAutoCollapse is
  // a one-way NUDGE reconciled against current state, not a continuous
  // override — see its docstring for the full contract.
  describe('expandWorkspaceLeft (narrow-viewport popout)', () => {
    test('expands in flow when the rail fits', () => {
      act(() => {
        useStore.setState({ workspaceLeftCollapsed: true, workspaceLeftMustCollapse: false });
        useStore.getState().expandWorkspaceLeft();
      });
      const s = useStore.getState();
      expect(s.workspaceLeftCollapsed).toBe(false);
      expect(s.workspaceLeftOverlayOpen).toBe(false);
      // Cleared so a later widen doesn't treat this as the shell's doing.
      expect(s.workspaceLeftAutoCollapsedByShell).toBe(false);
    });

    test('pops out instead when it does not fit, leaving the layout alone', () => {
      // The bug: expanding in flow here set workspaceLeftCollapsed=false, the
      // shell's width effect re-ran on that very change, measured that the
      // rail still doesn't fit, and collapsed it again before paint.
      act(() => {
        useStore.setState({ workspaceLeftCollapsed: true, workspaceLeftMustCollapse: true });
        useStore.getState().expandWorkspaceLeft();
      });
      const s = useStore.getState();
      expect(s.workspaceLeftOverlayOpen).toBe(true);
      // Still "collapsed" as far as layout is concerned — which is exactly why
      // the shell has nothing to undo.
      expect(s.workspaceLeftCollapsed).toBe(true);
    });

    test('a popped-out rail survives the shell re-asserting that it must collapse', () => {
      act(() => {
        useStore.setState({ workspaceLeftCollapsed: true, workspaceLeftMustCollapse: true });
        useStore.getState().expandWorkspaceLeft();
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: false });
      });
      expect(useStore.getState().workspaceLeftOverlayOpen).toBe(true);
    });

    test('the close control dismisses the popout rather than expanding in flow', () => {
      // `workspaceLeftCollapsed` is already true while popped out, so the plain
      // toggle would flip it to false — the opposite of closing.
      act(() => {
        useStore.setState({ workspaceLeftCollapsed: true, workspaceLeftOverlayOpen: true });
        useStore.getState().toggleWorkspaceLeftCollapsed();
      });
      const s = useStore.getState();
      expect(s.workspaceLeftOverlayOpen).toBe(false);
      expect(s.workspaceLeftCollapsed).toBe(true);
    });

    test('room again promotes the popout to an ordinary in-flow rail', () => {
      act(() => {
        useStore.setState({
          workspaceLeftCollapsed: true,
          workspaceLeftMustCollapse: true,
          workspaceLeftOverlayOpen: true,
        });
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      const s = useStore.getState();
      expect(s.workspaceLeftOverlayOpen).toBe(false);
      expect(s.workspaceLeftCollapsed).toBe(false);
    });

    test('applyWorkspaceAutoCollapse records whether the rail fits', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: false });
      });
      expect(useStore.getState().workspaceLeftMustCollapse).toBe(true);
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      expect(useStore.getState().workspaceLeftMustCollapse).toBe(false);
    });
  });

  describe('applyWorkspaceAutoCollapse (6c-T2 responsive shell)', () => {
    test('collapses a rail that is not already collapsed, tagging it as shell-driven', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: false });
      });
      const s = useStore.getState();
      expect(s.workspaceLeftCollapsed).toBe(true);
      expect(s.workspaceLeftAutoCollapsedByShell).toBe(true);
      expect(s.workspaceRightCollapsed).toBe(false);
    });

    test('re-expands a rail it previously auto-collapsed once space is available again', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: false });
      });
      expect(useStore.getState().workspaceLeftCollapsed).toBe(true);
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      const s = useStore.getState();
      expect(s.workspaceLeftCollapsed).toBe(false);
      expect(s.workspaceLeftAutoCollapsedByShell).toBe(false);
    });

    // Symmetric to the left-rail case above — the right rail's own re-expand
    // branch is a separate `else if` in the reducer and must be pinned
    // independently (a left-only regression test would never catch it).
    test('re-expands the RIGHT rail it previously auto-collapsed once space is available again', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: true });
      });
      expect(useStore.getState().workspaceRightCollapsed).toBe(true);
      expect(useStore.getState().workspaceRightAutoCollapsedByShell).toBe(true);
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      const s = useStore.getState();
      expect(s.workspaceRightCollapsed).toBe(false);
      expect(s.workspaceRightAutoCollapsedByShell).toBe(false);
    });

    test('never auto-expands a rail the USER collapsed manually', () => {
      act(() => {
        useStore.getState().toggleWorkspaceLeftCollapsed(); // manual collapse
      });
      expect(useStore.getState().workspaceLeftCollapsed).toBe(true);
      act(() => {
        // Plenty of room now — but this rail's collapse wasn't ours to undo.
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      expect(useStore.getState().workspaceLeftCollapsed).toBe(true);
    });

    test('a manual toggle takes ownership back — clears the shell-driven bookkeeping', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: false });
      });
      expect(useStore.getState().workspaceLeftAutoCollapsedByShell).toBe(true);
      act(() => {
        useStore.getState().toggleWorkspaceLeftCollapsed(); // user expands it
      });
      expect(useStore.getState().workspaceLeftCollapsed).toBe(false);
      expect(useStore.getState().workspaceLeftAutoCollapsedByShell).toBe(false);
      // Now a later "still too narrow" measurement collapses it again, but a
      // "fits now" measurement must NOT silently re-expand it — the user's
      // last action (re-collapsing themselves would look identical) owns it
      // until they touch the toggle again.
      act(() => {
        useStore.getState().toggleWorkspaceLeftCollapsed(); // user collapses again
      });
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: false });
      });
      expect(useStore.getState().workspaceLeftCollapsed).toBe(true);
    });

    test('left and right reconcile independently in the same call', () => {
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: true, right: true });
      });
      let s = useStore.getState();
      expect(s.workspaceLeftCollapsed).toBe(true);
      expect(s.workspaceRightCollapsed).toBe(true);
      act(() => {
        useStore.getState().applyWorkspaceAutoCollapse({ left: false, right: true });
      });
      s = useStore.getState();
      expect(s.workspaceLeftCollapsed).toBe(false);
      expect(s.workspaceRightCollapsed).toBe(true);
    });
  });

  test('reorderWorkspaceTabs moves a tab to the over slot', () => {
    act(() => {
      useStore.setState({
        workspaceTabs: [
          { id: 'a', type: 'project', name: 'a' },
          { id: 'b', type: 'dashboard', name: 'b' },
          { id: 'c', type: 'chart', name: 'c' },
        ],
      });
    });
    // Drag c onto a → [c, a, b].
    act(() => useStore.getState().reorderWorkspaceTabs('c', 'a'));
    expect(useStore.getState().workspaceTabs.map(t => t.id)).toEqual(['c', 'a', 'b']);
    // Drag a onto b → [c, b, a]. (Splice semantics: a removed, then inserted
    // at b's index — which after removal is index 1; result is [c, b, a].)
    act(() => useStore.getState().reorderWorkspaceTabs('a', 'b'));
    expect(useStore.getState().workspaceTabs.map(t => t.id)).toEqual(['c', 'b', 'a']);
    // Same-id is a no-op.
    act(() => useStore.getState().reorderWorkspaceTabs('a', 'a'));
    expect(useStore.getState().workspaceTabs.map(t => t.id)).toEqual(['c', 'b', 'a']);
    // Unknown id is a no-op.
    act(() => useStore.getState().reorderWorkspaceTabs('a', 'zzz'));
    expect(useStore.getState().workspaceTabs.map(t => t.id)).toEqual(['c', 'b', 'a']);
  });

  test('setWorkspaceLeftWidth clamps to [240, 480]', () => {
    act(() => useStore.getState().setWorkspaceLeftWidth(100));
    expect(useStore.getState().workspaceLeftWidth).toBe(240);
    act(() => useStore.getState().setWorkspaceLeftWidth(600));
    expect(useStore.getState().workspaceLeftWidth).toBe(480);
    act(() => useStore.getState().setWorkspaceLeftWidth(320));
    expect(useStore.getState().workspaceLeftWidth).toBe(320);
  });

  test('setWorkspaceRightWidth clamps to [280, 560]', () => {
    act(() => useStore.getState().setWorkspaceRightWidth(100));
    expect(useStore.getState().workspaceRightWidth).toBe(280);
    act(() => useStore.getState().setWorkspaceRightWidth(700));
    expect(useStore.getState().workspaceRightWidth).toBe(560);
    act(() => useStore.getState().setWorkspaceRightWidth(420));
    expect(useStore.getState().workspaceRightWidth).toBe(420);
  });

  test('setWorkspaceResizing only accepts left/right/null', () => {
    act(() => useStore.getState().setWorkspaceResizing('left'));
    expect(useStore.getState().workspaceResizing).toBe('left');
    act(() => useStore.getState().setWorkspaceResizing(null));
    expect(useStore.getState().workspaceResizing).toBeNull();
    act(() => useStore.getState().setWorkspaceResizing('right'));
    expect(useStore.getState().workspaceResizing).toBe('right');
    // Invalid values are rejected.
    act(() => useStore.getState().setWorkspaceResizing('top'));
    expect(useStore.getState().workspaceResizing).toBe('right');
  });

  test('setWorkspaceRightTab only accepts known tab keys', () => {
    act(() => {
      useStore.getState().setWorkspaceRightTab('outline');
    });
    expect(useStore.getState().workspaceRightTab).toBe('outline');
    act(() => {
      useStore.getState().setWorkspaceRightTab('not-a-tab');
    });
    // unchanged
    expect(useStore.getState().workspaceRightTab).toBe('outline');
  });

  // 6c-T2 / D6: 'build' is the exploration scope's ONLY right-rail tab.
  test('setWorkspaceRightTab accepts "build" (the exploration Insight+Chart CRUD tab)', () => {
    act(() => {
      useStore.getState().setWorkspaceRightTab('build');
    });
    expect(useStore.getState().workspaceRightTab).toBe('build');
  });

  test('setWorkspaceLens only accepts preview | lineage', () => {
    act(() => {
      useStore.getState().setWorkspaceLens('lineage');
    });
    expect(useStore.getState().workspaceLens).toBe('lineage');
    act(() => {
      useStore.getState().setWorkspaceLens('garbage');
    });
    expect(useStore.getState().workspaceLens).toBe('lineage');
  });

  // middle_pane_toggled telemetry (§3.4, VIS-797) ----------------------------

  test('toggling back to the canvas lens fires middle_pane_toggled with scope', () => {
    const events = [];
    const unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    try {
      act(() => {
        useStore.setState({
          workspaceLens: 'lineage',
          workspaceActiveObject: { type: 'dashboard', name: 'sales' },
        });
        useStore.getState().setWorkspaceLens('preview');
      });
    } finally {
      unsubscribe();
    }
    const toggled = events.filter(e => e.eventName === 'middle_pane_toggled');
    expect(toggled).toHaveLength(1);
    expect(toggled[0].payload).toEqual({
      pane: 'canvas',
      scope: 'dashboard',
      dashboardName: 'sales',
    });
  });

  test('middle_pane_toggled scope is root for the project tab and item for objects', () => {
    const events = [];
    const unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    try {
      act(() => {
        useStore.setState({ workspaceLens: 'lineage', workspaceActiveObject: null });
        useStore.getState().setWorkspaceLens('preview');
        useStore.setState({
          workspaceLens: 'lineage',
          workspaceActiveObject: { type: 'chart', name: 'rev' },
        });
        useStore.getState().setWorkspaceLens('preview');
      });
    } finally {
      unsubscribe();
    }
    const scopes = events
      .filter(e => e.eventName === 'middle_pane_toggled')
      .map(e => e.payload.scope);
    expect(scopes).toEqual(['root', 'item']);
  });

  test('the lineage direction does NOT emit from the store (LineageCanvas owns it)', () => {
    const events = [];
    const unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    try {
      act(() => {
        useStore.getState().setWorkspaceLens('lineage');
        // Re-selecting the current lens is a no-op too.
        useStore.setState({ workspaceLens: 'preview' });
        useStore.getState().setWorkspaceLens('preview');
      });
    } finally {
      unsubscribe();
    }
    expect(events.filter(e => e.eventName === 'middle_pane_toggled')).toHaveLength(0);
  });

  // Tab telemetry (VIS-810 / Track O O-1) ------------------------------------

  describe('tab telemetry', () => {
    let events;
    let unsubscribe;

    beforeEach(() => {
      events = [];
      unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    });

    afterEach(() => {
      unsubscribe();
    });

    test('openWorkspaceTab fires tab_opened for a new tab', () => {
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      });
      expect(events.map(e => e.eventName)).toEqual(['tab_opened']);
      expect(events[0].payload).toEqual({
        id: 'dashboard:d1',
        type: 'dashboard',
        name: 'd1',
        background: false,
      });
    });

    test('openWorkspaceTab on an already-open, non-active tab fires tab_switched (not tab_opened)', () => {
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
        useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      });
      events.length = 0;
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      });
      expect(events.map(e => e.eventName)).toEqual(['tab_switched']);
      expect(events[0].payload).toEqual({
        id: 'dashboard:d1',
        type: 'dashboard',
        name: 'd1',
        via: 'open',
      });
    });

    test('openWorkspaceTab on the already-active tab fires nothing', () => {
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      });
      events.length = 0;
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
      });
      expect(events).toHaveLength(0);
    });

    test('switchWorkspaceTab fires tab_switched only when focus actually changes', () => {
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
        useStore.getState().openWorkspaceTab({ type: 'chart', name: 'c1' });
      });
      events.length = 0;
      act(() => {
        useStore.getState().switchWorkspaceTab('dashboard:d1');
      });
      expect(events.map(e => e.eventName)).toEqual(['tab_switched']);
      events.length = 0;
      // Already active → no event.
      act(() => {
        useStore.getState().switchWorkspaceTab('dashboard:d1');
      });
      expect(events).toHaveLength(0);
      // Unknown id → no event.
      act(() => {
        useStore.getState().switchWorkspaceTab('nope:nope');
      });
      expect(events).toHaveLength(0);
    });

    test('closeWorkspaceTab fires tab_closed with the dirty flag', () => {
      act(() => {
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'd1' });
        useStore.getState().setWorkspaceTabDirty('dashboard:d1', true);
      });
      events.length = 0;
      act(() => {
        useStore.getState().closeWorkspaceTab('dashboard:d1');
      });
      expect(events.map(e => e.eventName)).toEqual(['tab_closed']);
      expect(events[0].payload).toEqual({
        id: 'dashboard:d1',
        type: 'dashboard',
        name: 'd1',
        dirty: true,
      });
    });

    test('closeWorkspaceTab on an unknown id fires nothing', () => {
      act(() => {
        useStore.getState().closeWorkspaceTab('nope:nope');
      });
      expect(events).toHaveLength(0);
    });

    test('openWorkspaceTabBackground fires tab_opened with background: true', () => {
      act(() => {
        useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'c1' });
      });
      expect(events.map(e => e.eventName)).toEqual(['tab_opened']);
      expect(events[0].payload).toEqual({
        id: 'chart:c1',
        type: 'chart',
        name: 'c1',
        background: true,
      });
      events.length = 0;
      // Already open → no duplicate event.
      act(() => {
        useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'c1' });
      });
      expect(events).toHaveLength(0);
    });
  });

  test('workspaceLensIntent: set, validate, and clear (VIS-779)', () => {
    act(() => {
      useStore.getState().setWorkspaceLensIntent({ objectKey: 'chart:rev', lens: 'lineage' });
    });
    expect(useStore.getState().workspaceLensIntent).toEqual({
      objectKey: 'chart:rev',
      lens: 'lineage',
    });
    // Invalid shapes are rejected without clobbering the current intent.
    act(() => {
      useStore.getState().setWorkspaceLensIntent({ lens: 'lineage' });
      useStore.getState().setWorkspaceLensIntent({ objectKey: 'chart:rev', lens: 'nope' });
    });
    expect(useStore.getState().workspaceLensIntent).toEqual({
      objectKey: 'chart:rev',
      lens: 'lineage',
    });
    act(() => {
      useStore.getState().clearWorkspaceLensIntent();
    });
    expect(useStore.getState().workspaceLensIntent).toBeNull();
  });

  test('setWorkspaceLensIntent(null) clears the intent directly (not just via clearWorkspaceLensIntent)', () => {
    act(() => {
      useStore.getState().setWorkspaceLensIntent({ objectKey: 'chart:rev', lens: 'lineage' });
      useStore.getState().setWorkspaceLensIntent(null);
    });
    expect(useStore.getState().workspaceLensIntent).toBeNull();
  });

  test('workspaceSemanticLayerFocusIntent: set, validate, and clear (VIS-1069)', () => {
    act(() => {
      useStore.getState().setWorkspaceSemanticLayerFocusIntent({ objectKey: 'metric:revenue' });
    });
    expect(useStore.getState().workspaceSemanticLayerFocusIntent).toEqual({
      objectKey: 'metric:revenue',
    });
    // An invalid shape (no objectKey) is rejected without clobbering the
    // current intent — mirrors `setWorkspaceLensIntent`'s guard.
    act(() => {
      useStore.getState().setWorkspaceSemanticLayerFocusIntent({});
    });
    expect(useStore.getState().workspaceSemanticLayerFocusIntent).toEqual({
      objectKey: 'metric:revenue',
    });
    act(() => {
      useStore.getState().clearWorkspaceSemanticLayerFocusIntent();
    });
    expect(useStore.getState().workspaceSemanticLayerFocusIntent).toBeNull();
  });

  test('setWorkspaceSemanticLayerFocusIntent(null) clears the intent directly', () => {
    act(() => {
      useStore.getState().setWorkspaceSemanticLayerFocusIntent({ objectKey: 'metric:revenue' });
      useStore.getState().setWorkspaceSemanticLayerFocusIntent(null);
    });
    expect(useStore.getState().workspaceSemanticLayerFocusIntent).toBeNull();
  });

  // Toast queue (Explore 2.0 Phase 2) ----------------------------------------

  test('showWorkspaceToast sets a message with a fresh key; a falsy message is a no-op', () => {
    act(() => {
      useStore.getState().showWorkspaceToast('Churn dig was deleted');
    });
    expect(useStore.getState().workspaceToast).toEqual(
      expect.objectContaining({ message: 'Churn dig was deleted' })
    );
    act(() => {
      useStore.setState({ workspaceToast: null });
      useStore.getState().showWorkspaceToast('');
    });
    expect(useStore.getState().workspaceToast).toBeNull();
  });

  test('dismissWorkspaceToast clears the toast', () => {
    act(() => {
      useStore.getState().showWorkspaceToast('Something happened');
      useStore.getState().dismissWorkspaceToast();
    });
    expect(useStore.getState().workspaceToast).toBeNull();
  });

  // Library source drill-down (Explore 2.0 Phase 3a / D9) --------------------

  test('toggleLibrarySourceRowExpanded flips a source row; a falsy sourceName is a no-op', () => {
    act(() => {
      useStore.getState().toggleLibrarySourceRowExpanded('analytics_db');
    });
    expect(useStore.getState().librarySourceRowExpanded.analytics_db).toBe(true);
    act(() => {
      useStore.getState().toggleLibrarySourceRowExpanded('analytics_db');
    });
    expect(useStore.getState().librarySourceRowExpanded.analytics_db).toBe(false);
    act(() => {
      useStore.getState().toggleLibrarySourceRowExpanded('');
      useStore.getState().toggleLibrarySourceRowExpanded(null);
    });
    // Neither no-op call touched the map at all.
    expect(useStore.getState().librarySourceRowExpanded).toEqual({ analytics_db: false });
  });

  // Canvas hover key (VIS-771 follow-up) --------------------------------------

  test('setWorkspaceCanvasHoverKey sets/clears the hover key, and is a reference-stable no-op when unchanged', () => {
    act(() => {
      useStore.getState().setWorkspaceCanvasHoverKey('row.0.item.1');
    });
    expect(useStore.getState().workspaceCanvasHoverKey).toBe('row.0.item.1');
    const stateBefore = useStore.getState();
    act(() => {
      useStore.getState().setWorkspaceCanvasHoverKey('row.0.item.1');
    });
    // Same key again — the state object reference is untouched (no-op set).
    expect(useStore.getState()).toBe(stateBefore);
    act(() => {
      useStore.getState().setWorkspaceCanvasHoverKey(null);
    });
    expect(useStore.getState().workspaceCanvasHoverKey).toBeNull();
  });

  // Outline tree (VIS-793 / Track F F-3) ------------------------------------

  test('setWorkspaceOutlineSelectedKey updates the selection key', () => {
    act(() => {
      useStore.getState().setWorkspaceOutlineSelectedKey('row.2.item.0');
    });
    expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.2.item.0');
    // Falsy / non-string inputs are ignored.
    act(() => {
      useStore.getState().setWorkspaceOutlineSelectedKey('');
    });
    expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.2.item.0');
  });

  // setWorkspaceSelection (VIS-994) — unified atomic selection routing -----------

  describe('setWorkspaceSelection', () => {
    test('sets both activeObject and outlineKey atomically', () => {
      act(() => {
        useStore.getState().setWorkspaceSelection({ type: 'chart', name: 'rev' }, 'row.0.item.0');
      });
      const s = useStore.getState();
      expect(s.workspaceActiveObject).toEqual({ type: 'chart', name: 'rev' });
      expect(s.workspaceOutlineSelectedKey).toBe('row.0.item.0');
    });

    // outlineKey is neither undefined nor null, but also not a (truthy)
    // string — the malformed-value branch that's neither "set" nor "reset".
    test('a non-string, non-null outlineKey is silently ignored (neither set nor reset)', () => {
      act(() => {
        useStore.setState({ workspaceOutlineSelectedKey: 'row.1' });
        useStore.getState().setWorkspaceSelection({ type: 'chart', name: 'rev' }, 42);
      });
      const s = useStore.getState();
      expect(s.workspaceActiveObject).toEqual({ type: 'chart', name: 'rev' });
      expect(s.workspaceOutlineSelectedKey).toBe('row.1');
    });

    test('clears activeObject when null passed', () => {
      act(() => {
        useStore.setState({ workspaceActiveObject: { type: 'chart', name: 'old' } });
        useStore.getState().setWorkspaceSelection(null, null);
      });
      expect(useStore.getState().workspaceActiveObject).toBeNull();
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
    });

    test('resets the outlineKey to dashboard when the object changes and outlineKey is undefined', () => {
      act(() => {
        useStore.setState({
          workspaceActiveObject: { type: 'dashboard', name: 'A' },
          workspaceOutlineSelectedKey: 'row.2.item.3',
        });
        useStore.getState().setWorkspaceSelection({ type: 'dashboard', name: 'B' }, undefined);
      });
      // A dashboard-A-scoped structure key must not leak onto dashboard B (VIS-978)
      // — the same stale-key reset the tab actions enforce.
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
      expect(useStore.getState().workspaceActiveObject).toEqual({ type: 'dashboard', name: 'B' });
    });

    test('keeps the outlineKey when re-selecting the SAME object with outlineKey undefined', () => {
      act(() => {
        useStore.setState({
          workspaceActiveObject: { type: 'dashboard', name: 'A' },
          workspaceOutlineSelectedKey: 'row.1',
        });
        useStore.getState().setWorkspaceSelection({ type: 'dashboard', name: 'A' }, undefined);
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.1');
      expect(useStore.getState().workspaceActiveObject).toEqual({ type: 'dashboard', name: 'A' });
    });

    test('does not update when both args are undefined', () => {
      act(() => {
        useStore.setState({
          workspaceOutlineSelectedKey: 'row.2',
          workspaceActiveObject: { type: 'chart', name: 'x' },
        });
        useStore.getState().setWorkspaceSelection(undefined, undefined);
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.2');
      expect(useStore.getState().workspaceActiveObject).toEqual({ type: 'chart', name: 'x' });
    });

    test('revealEdit switches the right rail to Edit and un-collapses it', () => {
      act(() => {
        useStore.setState({ workspaceRightTab: 'outline', workspaceRightCollapsed: true });
        useStore.getState().setWorkspaceSelection(undefined, 'row.0.item.1', { revealEdit: true });
      });
      const s = useStore.getState();
      expect(s.workspaceOutlineSelectedKey).toBe('row.0.item.1');
      expect(s.workspaceRightTab).toBe('edit');
      expect(s.workspaceRightCollapsed).toBe(false);
    });

    test('without revealEdit the rail tab and collapse state are untouched', () => {
      act(() => {
        useStore.setState({ workspaceRightTab: 'outline', workspaceRightCollapsed: true });
        useStore.getState().setWorkspaceSelection(undefined, 'row.1');
      });
      const s = useStore.getState();
      expect(s.workspaceOutlineSelectedKey).toBe('row.1');
      expect(s.workspaceRightTab).toBe('outline');
      expect(s.workspaceRightCollapsed).toBe(true);
    });

    test('revealEdit alone (no selection args) still reveals the Edit panel', () => {
      act(() => {
        useStore.setState({
          workspaceRightTab: 'outline',
          workspaceRightCollapsed: true,
          workspaceOutlineSelectedKey: 'row.3',
        });
        useStore.getState().setWorkspaceSelection(undefined, undefined, { revealEdit: true });
      });
      const s = useStore.getState();
      expect(s.workspaceRightTab).toBe('edit');
      expect(s.workspaceRightCollapsed).toBe(false);
      expect(s.workspaceOutlineSelectedKey).toBe('row.3');
    });
  });

  // Outline-key reset on active-object change (VIS-994 / former VIS-978) -------
  // A `row.N.item.M` key is scoped to one dashboard's structure; carrying it
  // onto a different object produces "Row not found" placeholders. Every tab
  // action that changes the active object resets the key to 'dashboard'.

  describe('outline-key reset on tab transitions', () => {
    const openDashA = () =>
      useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'dash-a' });
    const selectNestedNode = () =>
      useStore.setState({ workspaceOutlineSelectedKey: 'row.3.item.2' });

    test('openWorkspaceTab to a DIFFERENT object resets the outline key', () => {
      act(() => {
        openDashA();
        selectNestedNode();
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'dash-b' });
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
    });

    test('openWorkspaceTab re-focusing the SAME object keeps the outline key', () => {
      act(() => {
        openDashA();
        selectNestedNode();
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'dash-a' });
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.3.item.2');
    });

    test('switchWorkspaceTab to a different tab resets; to the same tab keeps', () => {
      act(() => {
        openDashA();
        useStore.getState().openWorkspaceTabBackground({ type: 'dashboard', name: 'dash-b' });
        selectNestedNode();
        useStore.getState().switchWorkspaceTab('dashboard:dash-a'); // same object
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.3.item.2');
      act(() => {
        useStore.getState().switchWorkspaceTab('dashboard:dash-b'); // different object
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
    });

    test('closeWorkspaceTab that shifts focus to another object resets the key', () => {
      act(() => {
        openDashA();
        useStore.getState().openWorkspaceTab({ type: 'dashboard', name: 'dash-b' });
        selectNestedNode();
        useStore.getState().closeWorkspaceTab('dashboard:dash-b'); // focus falls back to dash-a
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
    });

    test('closeWorkspaceTab of a background tab keeps the active selection', () => {
      act(() => {
        openDashA();
        useStore.getState().openWorkspaceTabBackground({ type: 'dashboard', name: 'dash-b' });
        selectNestedNode();
        useStore.getState().closeWorkspaceTab('dashboard:dash-b'); // active tab unchanged
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.3.item.2');
    });

    test('hydrateWorkspaceTabs onto a different active object resets the key', () => {
      act(() => {
        openDashA();
        selectNestedNode();
        useStore
          .getState()
          .hydrateWorkspaceTabs(
            [{ id: 'dashboard:dash-b', type: 'dashboard', name: 'dash-b' }],
            'dashboard:dash-b'
          );
      });
      expect(useStore.getState().workspaceOutlineSelectedKey).toBe('dashboard');
    });
  });

  describe('hydrateWorkspaceTabs edge cases', () => {
    test('a falsy `tabs` argument hydrates an empty strip with nothing active', () => {
      act(() => {
        useStore.getState().hydrateWorkspaceTabs(null, null);
      });
      const s = useStore.getState();
      expect(s.workspaceTabs).toEqual([]);
      expect(s.workspaceActiveTabId).toBeNull();
      expect(s.workspaceActiveObject).toBeNull();
    });

    test('omitting activeTabId defaults focus to the FIRST hydrated tab', () => {
      act(() => {
        useStore.getState().hydrateWorkspaceTabs([
          { id: 'dashboard:d1', type: 'dashboard', name: 'd1' },
          { id: 'chart:c1', type: 'chart', name: 'c1' },
        ]);
      });
      const s = useStore.getState();
      expect(s.workspaceActiveTabId).toBe('dashboard:d1');
      expect(s.workspaceActiveObject).toEqual({ type: 'dashboard', name: 'd1' });
    });

    test('an activeTabId that matches no hydrated tab leaves nothing active', () => {
      act(() => {
        useStore.getState().hydrateWorkspaceTabs(
          [{ id: 'dashboard:d1', type: 'dashboard', name: 'd1' }],
          'dashboard:does-not-exist'
        );
      });
      const s = useStore.getState();
      expect(s.workspaceActiveTabId).toBe('dashboard:does-not-exist');
      expect(s.workspaceActiveObject).toBeNull();
    });
  });

  // Source outline (VIS-1004) — disjoint selection key + per-source expand -----

  test('setWorkspaceSourceOutlineSelectedKey selects, toggles off, and stays disjoint', () => {
    const key = 'source-outline::analytics_db::db::main::table::orders';
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineSelectedKey(key);
    });
    expect(useStore.getState().workspaceSourceOutlineSelectedKey).toBe(key);
    // The dashboard outline key is never touched by the source selection.
    expect(useStore.getState().workspaceOutlineSelectedKey).not.toBe(key);
    // Re-selecting the same key toggles the selection off.
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineSelectedKey(key);
    });
    expect(useStore.getState().workspaceSourceOutlineSelectedKey).toBeNull();
  });

  test('setWorkspaceSourceOutlineSelectedKey(null) explicitly clears a DIFFERENT current selection (not just the toggle-off path)', () => {
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineSelectedKey('source-outline::db::main::table::orders');
      useStore.getState().setWorkspaceSourceOutlineSelectedKey(null);
    });
    expect(useStore.getState().workspaceSourceOutlineSelectedKey).toBeNull();
  });

  test('setWorkspaceSourceOutlineSelectedKey rejects a non-string, non-null key (leaves selection untouched)', () => {
    act(() => {
      useStore.setState({ workspaceSourceOutlineSelectedKey: 'source-outline::db::main' });
      useStore.getState().setWorkspaceSourceOutlineSelectedKey(42);
    });
    expect(useStore.getState().workspaceSourceOutlineSelectedKey).toBe('source-outline::db::main');
  });

  test('toggleWorkspaceSourceOutlineExpanded adds/removes a node per source', () => {
    act(() => {
      useStore.getState().toggleWorkspaceSourceOutlineExpanded('src_a', 'node-1');
      useStore.getState().toggleWorkspaceSourceOutlineExpanded('src_b', 'node-2');
    });
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_a).toEqual(['node-1']);
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_b).toEqual(['node-2']);
    // Toggling the same node removes it without touching the other source.
    act(() => {
      useStore.getState().toggleWorkspaceSourceOutlineExpanded('src_a', 'node-1');
    });
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_a).toEqual([]);
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_b).toEqual(['node-2']);
  });

  test('toggleWorkspaceSourceOutlineExpanded is a no-op without both a sourceName and a nodeKey', () => {
    act(() => {
      useStore.setState({ workspaceSourceOutlineExpanded: {} });
      useStore.getState().toggleWorkspaceSourceOutlineExpanded('', 'node-1');
      useStore.getState().toggleWorkspaceSourceOutlineExpanded('src_a', '');
      useStore.getState().toggleWorkspaceSourceOutlineExpanded(null, null);
    });
    expect(useStore.getState().workspaceSourceOutlineExpanded).toEqual({});
  });

  test('setWorkspaceSourceOutlineData caches a payload, evicts on null, and no-ops without a sourceName', () => {
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineData('analytics_db', { nodes: ['t1'] });
    });
    expect(useStore.getState().workspaceSourceOutlineDataCache.analytics_db).toEqual({
      nodes: ['t1'],
    });
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineData('analytics_db', null);
    });
    expect(useStore.getState().workspaceSourceOutlineDataCache).not.toHaveProperty('analytics_db');
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineData('', { nodes: ['ignored'] });
    });
    expect(useStore.getState().workspaceSourceOutlineDataCache).toEqual({});
  });

  test('setWorkspaceSourceOutlineExpanded replaces a source expanded set (auto-expand)', () => {
    act(() => {
      useStore
        .getState()
        .setWorkspaceSourceOutlineExpanded('src_a', ['db::main', 'db::main::schema::public']);
    });
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_a).toEqual([
      'db::main',
      'db::main::schema::public',
    ]);
    // Non-array input is ignored.
    act(() => {
      useStore.getState().setWorkspaceSourceOutlineExpanded('src_a', 'not-an-array');
    });
    expect(useStore.getState().workspaceSourceOutlineExpanded.src_a).toEqual([
      'db::main',
      'db::main::schema::public',
    ]);
  });

  test('addDashboardRow appends an empty row + selects it, optimistically (no persist, #46)', () => {
    const saveDashboard = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        dashboards: [
          { name: 'd1', config: { name: 'd1', rows: [{ height: 'small', items: [] }] } },
        ],
        dashboardBaselines: {},
        saveDashboard,
      });
    });

    let returned;
    act(() => {
      returned = useStore.getState().addDashboardRow('d1');
    });

    const dash = useStore.getState().dashboards.find((d) => d.name === 'd1');
    expect(dash.config.rows).toHaveLength(2);
    expect(dash.config.rows[1]).toEqual({ height: 'medium', items: [] });
    expect(returned).toBe(1);
    expect(useStore.getState().workspaceOutlineSelectedKey).toBe('row.1');
    // #46: nothing persists — the row lands in the working copy and the pre-edit
    // config is captured as the baseline for the explicit Save/Discard footer.
    expect(saveDashboard).not.toHaveBeenCalled();
    expect(useStore.getState().dashboardBaselines.d1).toEqual({
      name: 'd1',
      rows: [{ height: 'small', items: [] }],
    });
  });

  test('addDashboardRow is a no-op for an unknown dashboard', () => {
    act(() => {
      useStore.setState({ dashboards: [], saveDashboard: jest.fn() });
    });
    let returned;
    act(() => {
      returned = useStore.getState().addDashboardRow('missing');
    });
    expect(returned).toBeNull();
    expect(useStore.getState().saveDashboard).not.toHaveBeenCalled();
  });

  test('addDashboardRow is a no-op for a falsy dashboardName (never reaches the list scan)', () => {
    act(() => {
      useStore.setState({ dashboards: [{ name: 'd1', config: { rows: [] } }], saveDashboard: jest.fn() });
    });
    let returned;
    act(() => {
      returned = useStore.getState().addDashboardRow('');
    });
    expect(returned).toBeNull();
    expect(useStore.getState().saveDashboard).not.toHaveBeenCalled();
  });

  test('addDashboardRow returns null when the `dashboards` collection is missing from the store entirely', () => {
    act(() => {
      useStore.setState({ dashboards: undefined, saveDashboard: jest.fn() });
    });
    let returned;
    act(() => {
      returned = useStore.getState().addDashboardRow('d1');
    });
    expect(returned).toBeNull();
  });

  test('addDashboardRow tolerates a config with no `rows` array yet (starts a fresh one)', () => {
    const saveDashboard = jest.fn();
    act(() => {
      useStore.setState({
        dashboards: [{ name: 'd1', config: { name: 'd1' } }], // no `rows` at all
        saveDashboard,
      });
    });
    let returned;
    act(() => {
      returned = useStore.getState().addDashboardRow('d1');
    });
    expect(returned).toBe(0);
    const dash = useStore.getState().dashboards.find((d) => d.name === 'd1');
    expect(dash.config.rows).toEqual([{ height: 'medium', items: [] }]);
  });

  test('addDashboardRow never persists — the working copy holds the new row (#46)', () => {
    const saveDashboard = jest.fn();
    act(() => {
      useStore.setState({
        dashboards: [{ name: 'd1', config: { name: 'd1', rows: [] } }],
        dashboardBaselines: {},
        saveDashboard,
      });
    });
    act(() => {
      useStore.getState().addDashboardRow('d1');
    });
    expect(saveDashboard).not.toHaveBeenCalled();
    expect(useStore.getState().dashboards.find((d) => d.name === 'd1').config.rows).toHaveLength(1);
  });

  test('updateDashboardConfigOptimistic replaces the draft config without saving (VIS-802)', () => {
    const saveDashboard = jest.fn();
    act(() => {
      useStore.setState({
        dashboards: [{ name: 'd1', config: { name: 'd1', rows: [] } }],
        saveDashboard,
      });
    });

    const nextConfig = { name: 'd1', rows: [{ height: 'large', items: [] }] };
    let returned;
    act(() => {
      returned = useStore.getState().updateDashboardConfigOptimistic('d1', nextConfig);
    });

    expect(returned).toBe(true);
    const dash = useStore.getState().dashboards.find((d) => d.name === 'd1');
    expect(dash.config.rows[0].height).toBe('large');
    // It only mutates the in-memory list — never persists.
    expect(saveDashboard).not.toHaveBeenCalled();
  });

  test('updateDashboardConfigOptimistic is a no-op for an unknown dashboard (VIS-802)', () => {
    act(() => {
      useStore.setState({ dashboards: [] });
    });
    let returned;
    act(() => {
      returned = useStore.getState().updateDashboardConfigOptimistic('missing', { rows: [] });
    });
    expect(returned).toBe(false);
  });

  test('updateDashboardConfigOptimistic is a no-op for a falsy dashboardName', () => {
    act(() => {
      useStore.setState({ dashboards: [{ name: 'd1', config: { rows: [] } }] });
    });
    let returned;
    act(() => {
      returned = useStore.getState().updateDashboardConfigOptimistic('', { rows: [] });
    });
    expect(returned).toBe(false);
  });

  test('updateDashboardConfigOptimistic tolerates a store with no `dashboards` collection at all', () => {
    act(() => {
      useStore.setState({ dashboards: undefined });
    });
    let returned;
    act(() => {
      returned = useStore.getState().updateDashboardConfigOptimistic('d1', { rows: [] });
    });
    expect(returned).toBe(false);
  });

  describe('updateDashboardConfigOptimistic keeps the selection on its node (VIS-1533)', () => {
    const weekly = { width: 8, chart: '${ref(weekly)}' };
    const payment = { width: 4, chart: '${ref(payment)}' };
    const kpi = { width: 12, chart: '${ref(kpi)}' };
    const rowA = { height: 'medium', items: [weekly, payment] };
    const rowB = { height: 'small', items: [kpi] };

    const seed = (selectedKey, activeObject = { type: 'dashboard', name: 'd1' }) => {
      act(() => {
        useStore.setState({
          dashboards: [{ name: 'd1', config: { name: 'd1', rows: [rowA, rowB] } }],
          workspaceActiveObject: activeObject,
          workspaceOutlineSelectedKey: selectedKey,
        });
      });
    };
    const commit = rows =>
      act(() => {
        useStore.getState().updateDashboardConfigOptimistic('d1', { name: 'd1', rows });
      });
    const selectedKey = () => useStore.getState().workspaceOutlineSelectedKey;

    test('a reordered item keeps its selection at its new index', () => {
      seed('row.0.item.1');
      commit([{ ...rowA, items: [payment, weekly] }, rowB]);
      expect(selectedKey()).toBe('row.0.item.0');
    });

    test('an item inside a reordered row keeps its selection', () => {
      seed('row.1.item.0');
      commit([rowB, rowA]);
      expect(selectedKey()).toBe('row.0.item.0');
    });

    test('a selected row follows a row reorder', () => {
      seed('row.0');
      commit([rowB, rowA]);
      expect(selectedKey()).toBe('row.1');
    });

    test('the selection is left alone when the selected node was replaced', () => {
      seed('row.0.item.1');
      commit([{ ...rowA, items: [weekly, { ...payment, width: 6 }] }, rowB]);
      expect(selectedKey()).toBe('row.0.item.1');
    });

    test('the selection is left alone when it belongs to another open object', () => {
      seed('row.0.item.1', { type: 'dashboard', name: 'other' });
      commit([{ ...rowA, items: [payment, weekly] }, rowB]);
      expect(selectedKey()).toBe('row.0.item.1');
    });

    test('the dashboard chrome selection is left alone', () => {
      seed('dashboard');
      commit([rowB, rowA]);
      expect(selectedKey()).toBe('dashboard');
    });
  });

  // ── #46: dashboard explicit-save working copy ──────────────────────────────
  describe('dashboard working copy (#46)', () => {
    const seedDashboard = (config, extra = {}) => {
      act(() => {
        useStore.setState({
          dashboards: [{ name: 'd1', config: { name: 'd1', ...config } }],
          dashboardBaselines: {},
          saveDashboard: jest.fn(() => Promise.resolve({ success: true })),
          checkCommitStatus: jest.fn(),
          ...extra,
        });
      });
    };

    test('captureDashboardBaseline snapshots the pre-edit config once', () => {
      seedDashboard({ rows: [{ height: 'small', items: [] }] });
      act(() => useStore.getState().captureDashboardBaseline('d1'));
      expect(useStore.getState().dashboardBaselines.d1).toEqual({
        name: 'd1',
        rows: [{ height: 'small', items: [] }],
      });

      // A second capture after a mutation must NOT overwrite the baseline.
      act(() =>
        useStore.getState().updateDashboardConfigOptimistic('d1', {
          name: 'd1',
          rows: [{ height: 'large', items: [] }],
        })
      );
      act(() => useStore.getState().captureDashboardBaseline('d1'));
      expect(useStore.getState().dashboardBaselines.d1.rows[0].height).toBe('small');
    });

    test('isDashboardDirty is false until the working copy diverges from the baseline', () => {
      seedDashboard({ rows: [{ height: 'small', items: [] }] });
      expect(useStore.getState().isDashboardDirty('d1')).toBe(false); // no baseline yet

      act(() => useStore.getState().captureDashboardBaseline('d1'));
      expect(useStore.getState().isDashboardDirty('d1')).toBe(false); // baseline === working

      act(() =>
        useStore.getState().updateDashboardConfigOptimistic('d1', {
          name: 'd1',
          rows: [{ height: 'large', items: [] }],
        })
      );
      expect(useStore.getState().isDashboardDirty('d1')).toBe(true);
    });

    test('commitDashboardEdits persists the working copy and clears the baseline', async () => {
      const saveDashboard = jest.fn(() => Promise.resolve({ success: true }));
      seedDashboard({ rows: [{ height: 'small', items: [] }] }, { saveDashboard });

      act(() => useStore.getState().captureDashboardBaseline('d1'));
      act(() =>
        useStore.getState().updateDashboardConfigOptimistic('d1', {
          name: 'd1',
          rows: [{ height: 'large', items: [] }],
        })
      );

      let result;
      await act(async () => {
        result = await useStore.getState().commitDashboardEdits('d1');
      });
      expect(result).toEqual({ success: true });
      expect(saveDashboard).toHaveBeenCalledWith('d1', {
        name: 'd1',
        rows: [{ height: 'large', items: [] }],
      });
      expect(useStore.getState().dashboardBaselines.d1).toBeUndefined();
    });

    test('discardDashboardEdits reverts the working copy to the baseline and drops it', () => {
      seedDashboard({ rows: [{ height: 'small', items: [] }] });
      act(() => useStore.getState().captureDashboardBaseline('d1'));
      act(() =>
        useStore.getState().updateDashboardConfigOptimistic('d1', {
          name: 'd1',
          rows: [{ height: 'large', items: [] }, { height: 'medium', items: [] }],
        })
      );
      expect(useStore.getState().isDashboardDirty('d1')).toBe(true);

      act(() => useStore.getState().discardDashboardEdits('d1'));
      const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
      expect(dash.config).toEqual({ name: 'd1', rows: [{ height: 'small', items: [] }] });
      expect(useStore.getState().dashboardBaselines.d1).toBeUndefined();
      expect(useStore.getState().isDashboardDirty('d1')).toBe(false);
    });

    test('discardDashboardEdits is a no-op when there is nothing to discard', () => {
      seedDashboard({ rows: [{ height: 'small', items: [] }] });
      act(() => useStore.getState().discardDashboardEdits('d1'));
      const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
      expect(dash.config.rows[0].height).toBe('small');
    });

    // The dashboard working copy gets the same per-object draft persistence as
    // the leaf panels: an open editing session survives a reload AND an
    // unrelated mid-edit refetch (a level rename saving a DIFFERENT dashboard
    // refetches the whole collection).
    describe('draft persistence across a refetch', () => {
      const startEditing = () => {
        seedDashboard({ rows: [{ height: 'small', items: [] }] });
        act(() => useStore.getState().captureDashboardBaseline('d1'));
        act(() =>
          useStore.getState().updateDashboardConfigOptimistic('d1', {
            name: 'd1',
            rows: [{ height: 'large', items: [] }],
          })
        );
      };

      test('an unsaved working copy is restored over a fresh server list', () => {
        startEditing();
        // A refetch replaces the list with server truth and drops every
        // baseline (what dashboardStore.fetchDashboards does)…
        act(() => {
          useStore.setState({
            dashboards: [{ name: 'd1', config: { name: 'd1', rows: [{ height: 'small', items: [] }] } }],
            dashboardBaselines: {},
          });
          useStore.getState().hydrateDashboardDrafts();
        });

        // …and the unsaved edit comes back, still marked unsaved.
        const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
        expect(dash.config.rows[0].height).toBe('large');
        expect(useStore.getState().isDashboardDirty('d1')).toBe(true);
      });

      test('a draft is dropped when the server config moved on underneath', () => {
        startEditing();
        act(() => {
          useStore.setState({
            // Someone else saved this dashboard while we were editing.
            dashboards: [
              { name: 'd1', config: { name: 'd1', rows: [{ height: 'xlarge', items: [] }] } },
            ],
            dashboardBaselines: {},
          });
          useStore.getState().hydrateDashboardDrafts();
        });

        const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
        expect(dash.config.rows[0].height).toBe('xlarge'); // server truth wins
        expect(useStore.getState().isDashboardDirty('d1')).toBe(false);
      });

      test('Discard clears the stored draft, so a refetch does not resurrect it', () => {
        startEditing();
        act(() => useStore.getState().discardDashboardEdits('d1'));
        act(() => {
          useStore.setState({
            dashboards: [{ name: 'd1', config: { name: 'd1', rows: [{ height: 'small', items: [] }] } }],
            dashboardBaselines: {},
          });
          useStore.getState().hydrateDashboardDrafts();
        });
        const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
        expect(dash.config.rows[0].height).toBe('small');
      });

      test('a successful Save clears the stored draft', async () => {
        const saveDashboard = jest.fn(() => Promise.resolve({ success: true }));
        startEditing();
        act(() => useStore.setState({ saveDashboard }));
        await act(async () => {
          await useStore.getState().commitDashboardEdits('d1');
        });

        act(() => {
          useStore.setState({
            dashboards: [{ name: 'd1', config: { name: 'd1', rows: [{ height: 'large', items: [] }] } }],
            dashboardBaselines: {},
          });
          useStore.getState().hydrateDashboardDrafts();
        });
        expect(useStore.getState().isDashboardDirty('d1')).toBe(false);
      });

      test('an optimistic write with no open editing session stores nothing', () => {
        seedDashboard({ rows: [{ height: 'small', items: [] }] });
        // No captureDashboardBaseline → not an editing session (this is the
        // path useRecordSave takes for its own optimistic writes).
        act(() =>
          useStore.getState().updateDashboardConfigOptimistic('d1', {
            name: 'd1',
            rows: [{ height: 'large', items: [] }],
          })
        );
        act(() => {
          useStore.setState({
            dashboards: [{ name: 'd1', config: { name: 'd1', rows: [{ height: 'small', items: [] }] } }],
            dashboardBaselines: {},
          });
          useStore.getState().hydrateDashboardDrafts();
        });
        const dash = useStore.getState().dashboards.find(d => d.name === 'd1');
        expect(dash.config.rows[0].height).toBe('small');
      });
    });
  });

  test('updateRecordConfigOptimistic replaces a non-dashboard record config without saving (VIS-1018)', () => {
    const saveChart = jest.fn();
    act(() => {
      useStore.setState({
        charts: [{ name: 'c1', config: { name: 'c1', type: 'scatter' } }],
        saveChart,
      });
    });

    const nextConfig = { name: 'c1', type: 'bar' };
    let returned;
    act(() => {
      returned = useStore.getState().updateRecordConfigOptimistic('chart', 'c1', nextConfig);
    });

    expect(returned).toBe(true);
    const chart = useStore.getState().charts.find((c) => c.name === 'c1');
    expect(chart.config.type).toBe('bar');
    // It only mutates the in-memory list — never persists.
    expect(saveChart).not.toHaveBeenCalled();
  });

  test('updateRecordConfigOptimistic handles bare (un-enveloped) entries (VIS-1018)', () => {
    act(() => {
      useStore.setState({
        markdowns: [{ name: 'md1', markdown: '# old' }],
      });
    });

    let returned;
    act(() => {
      returned = useStore
        .getState()
        .updateRecordConfigOptimistic('markdown', 'md1', { name: 'md1', markdown: '# new' });
    });

    expect(returned).toBe(true);
    const md = useStore.getState().markdowns.find((m) => m.name === 'md1');
    expect(md.markdown).toBe('# new');
  });

  test('updateRecordConfigOptimistic delegates dashboards to updateDashboardConfigOptimistic (VIS-1018)', () => {
    act(() => {
      useStore.setState({
        dashboards: [{ name: 'd1', config: { name: 'd1', rows: [] } }],
        saveDashboard: jest.fn(),
      });
    });

    let returned;
    act(() => {
      returned = useStore
        .getState()
        .updateRecordConfigOptimistic('dashboard', 'd1', {
          name: 'd1',
          rows: [{ height: 'large', items: [] }],
        });
    });

    expect(returned).toBe(true);
    const dash = useStore.getState().dashboards.find((d) => d.name === 'd1');
    expect(dash.config.rows[0].height).toBe('large');
  });

  test('updateRecordConfigOptimistic is a no-op for unknown type / name (VIS-1018)', () => {
    act(() => {
      useStore.setState({ charts: [] });
    });
    expect(useStore.getState().updateRecordConfigOptimistic('bogus', 'x', {})).toBe(false);
    expect(useStore.getState().updateRecordConfigOptimistic('chart', 'missing', {})).toBe(false);
    expect(useStore.getState().updateRecordConfigOptimistic('chart', '', {})).toBe(false);
  });

  test('updateRecordConfigOptimistic tolerates a store with no collection array at all for the type', () => {
    act(() => {
      useStore.setState({ charts: undefined });
    });
    expect(useStore.getState().updateRecordConfigOptimistic('chart', 'c1', {})).toBe(false);
  });
});

describe('workspace VIEWS — the three destinations (D1, Explore 2.0 Phase 0)', () => {
  beforeEach(reset);

  test('activateWorkspaceView sets the active view and PARKS any active document tab', () => {
    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    expect(useStore.getState().workspaceActiveTabId).toBe('chart:revenue');

    act(() => {
      useStore.getState().activateWorkspaceView('semantic-layer');
    });
    const s = useStore.getState();
    expect(s.workspaceActiveView).toBe('semantic-layer');
    // Parked, not closed — the tab record survives.
    expect(s.workspaceActiveTabId).toBeNull();
    expect(s.workspaceActiveObject).toBeNull();
    expect(s.workspaceTabs.some((t) => t.id === 'chart:revenue')).toBe(true);
  });

  test('activateWorkspaceView on the SAME view with no active tab fires no telemetry (both OR operands false)', () => {
    const events = [];
    const unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    try {
      act(() => {
        useStore.setState({ workspaceActiveView: 'project', workspaceActiveTabId: null });
        useStore.getState().activateWorkspaceView('project');
      });
      expect(events.filter(e => e.eventName === 'view_activated')).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  test('activateWorkspaceView on the SAME view still fires telemetry when a tab was active (parking it)', () => {
    const events = [];
    const unsubscribe = setWorkspaceTelemetryListener(e => events.push(e));
    try {
      act(() => {
        useStore.setState({ workspaceActiveView: 'project' });
        useStore.getState().activateWorkspaceTab({ type: 'chart', name: 'revenue' });
      });
      events.length = 0;
      act(() => {
        // Same view the tab's owning destination already resolved to
        // ('project'), but a tab IS currently active — the right OR operand
        // alone must still fire the event.
        useStore.getState().activateWorkspaceView('project');
      });
      expect(events.filter(e => e.eventName === 'view_activated')).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  test('activateWorkspaceView rejects an unknown view key', () => {
    act(() => {
      useStore.getState().activateWorkspaceView('bogus');
    });
    expect(useStore.getState().workspaceActiveView).toBe('project');
  });

  test('openWorkspaceView routes through the registered URL navigator AND activates immediately (VIS-1050 gate); falls back to the direct write with none registered', () => {
    const nav = jest.fn();
    act(() => {
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().openWorkspaceView('semantic-layer');
    });
    expect(nav).toHaveBeenCalledWith('/workspace/semantic-layer');
    // Routed through the URL (shareable links / Back-button history / reload
    // still read it) AND activated in the store IMMEDIATELY — see
    // `openWorkspaceTab`'s test for the full VIS-1050 rationale.
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');

    act(() => {
      useStore.getState().registerWorkspaceUrlNavigate(null);
      useStore.getState().openWorkspaceView('explorer');
    });
    // No router registered — falls back to the direct store write.
    expect(useStore.getState().workspaceActiveView).toBe('explorer');
  });

  test('openWorkspaceView rejects an unknown view key without navigating or activating', () => {
    const nav = jest.fn();
    act(() => {
      useStore.setState({ workspaceActiveView: 'project' });
      useStore.getState().registerWorkspaceUrlNavigate(nav);
      useStore.getState().openWorkspaceView('bogus-view');
    });
    expect(nav).not.toHaveBeenCalled();
    expect(useStore.getState().workspaceActiveView).toBe('project');
  });

  test('openWorkspaceTab / activateWorkspaceTab with a VIEW-typed payload delegate to the view actions (legacy call-site back-compat)', () => {
    // ProjectEditor's "Semantic Layer" button still calls
    // `openWorkspaceTab({ type: 'semantic-layer', ... })` — it must keep
    // working as a view activation, not create a tab record.
    act(() => {
      useStore.getState().openWorkspaceTab({
        id: 'semantic-layer:semantic-layer',
        type: 'semantic-layer',
        name: 'semantic-layer',
      });
    });
    const s = useStore.getState();
    expect(s.workspaceActiveView).toBe('semantic-layer');
    expect(s.workspaceTabs).toHaveLength(0);
  });

  test('deep-link rule: activateWorkspaceTab sets workspaceActiveView to the document’s OWNING destination', () => {
    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'chart', name: 'revenue' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('project');

    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'metric', name: 'churn' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');

    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'dimension', name: 'segment' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');

    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'relation', name: 'orders_customers' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');
  });

  test('closeWorkspaceTab hands the view off to the newly-focused tab’s owning destination', () => {
    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'metric', name: 'churn' });
      useStore.getState().openWorkspaceTabBackground({ type: 'chart', name: 'revenue' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');

    act(() => {
      useStore.getState().closeWorkspaceTab('metric:churn');
    });
    // The remaining tab (chart, project-owned) takes over the center AND the view.
    expect(useStore.getState().workspaceActiveTabId).toBe('chart:revenue');
    expect(useStore.getState().workspaceActiveView).toBe('project');
  });

  test('closeWorkspaceTab leaves the view exactly where it was when NO tab remains (01-ux-spec.md §1 / §4 "Park")', () => {
    act(() => {
      useStore.getState().activateWorkspaceTab({ type: 'metric', name: 'churn' });
    });
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');

    act(() => {
      useStore.getState().closeWorkspaceTab('metric:churn');
    });
    expect(useStore.getState().workspaceTabs).toHaveLength(0);
    expect(useStore.getState().workspaceActiveTabId).toBeNull();
    // NOT reset to 'project' — the destination stays Semantic Layer.
    expect(useStore.getState().workspaceActiveView).toBe('semantic-layer');
  });

  test('restoreWorkspaceTabs scrubs any persisted project/semantic-layer/explorer records (one-time tab-set migration)', () => {
    act(() => {
      useStore.getState().restoreWorkspaceTabs([
        { id: 'project:analytics', type: 'project', name: 'analytics' },
        { id: 'semantic-layer:semantic-layer', type: 'semantic-layer', name: 'semantic-layer' },
        { id: 'explorer:explorer', type: 'explorer', name: 'explorer' },
        { id: 'chart:revenue', type: 'chart', name: 'revenue' },
      ]);
    });
    const tabs = useStore.getState().workspaceTabs;
    expect(tabs).toHaveLength(1);
    expect(tabs[0].id).toBe('chart:revenue');
  });
});

describe('workspace pivot draft actions (VIS-1008)', () => {
  beforeEach(() => {
    act(() => {
      useStore.setState({ workspacePivotDraft: null, tables: [], saveTable: undefined });
    });
  });

  test('setWorkspacePivotDraft normalises a partial draft (defaults missing shelves to [])', () => {
    act(() => {
      useStore.getState().setWorkspacePivotDraft({
        tableName: 'sales-pivot-table',
        columns: ['${ref(s).region}'],
      });
    });
    const draft = useStore.getState().workspacePivotDraft;
    expect(draft).toEqual({
      tableName: 'sales-pivot-table',
      columns: ['${ref(s).region}'],
      rows: [],
      values: [],
    });
  });

  test('setWorkspacePivotDraft defaults a non-array `columns` to [] too (not just when omitted)', () => {
    act(() => {
      useStore.getState().setWorkspacePivotDraft({
        tableName: 't',
        columns: 'not-an-array',
        rows: ['${ref(s).cat}'],
        values: ['sum(${ref(s).rev})'],
      });
    });
    expect(useStore.getState().workspacePivotDraft).toEqual({
      tableName: 't',
      columns: [],
      rows: ['${ref(s).cat}'],
      values: ['sum(${ref(s).rev})'],
    });
  });

  test('setWorkspacePivotDraft defaults a missing tableName to null', () => {
    act(() => {
      useStore.getState().setWorkspacePivotDraft({ columns: [] });
    });
    expect(useStore.getState().workspacePivotDraft.tableName).toBeNull();
  });

  test('setWorkspacePivotDraft with a falsy value clears the draft', () => {
    act(() => {
      useStore.getState().setWorkspacePivotDraft({ tableName: 't', columns: [] });
      useStore.getState().setWorkspacePivotDraft(null);
    });
    expect(useStore.getState().workspacePivotDraft).toBeNull();
  });

  test('resetWorkspacePivotDraft clears the draft', () => {
    act(() => {
      useStore.getState().setWorkspacePivotDraft({ tableName: 't', columns: [] });
      useStore.getState().resetWorkspacePivotDraft();
    });
    expect(useStore.getState().workspacePivotDraft).toBeNull();
  });

  test('commitWorkspacePivotDraft merges the draft onto the existing table config and calls saveTable', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        tables: [
          {
            name: 'sales-pivot-table',
            config: { name: 'sales-pivot-table', rows_per_page: 25, format_cells: { foo: 1 } },
          },
        ],
        workspacePivotDraft: {
          tableName: 'sales-pivot-table',
          columns: ['${ref(s).region}'],
          rows: ['${ref(s).category}'],
          values: ['sum(${ref(s).revenue})'],
        },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraft();
    });
    expect(result).toEqual({ success: true });
    expect(saveTable).toHaveBeenCalledTimes(1);
    const [name, config] = saveTable.mock.calls[0];
    expect(name).toBe('sales-pivot-table');
    // Existing non-pivot fields are preserved; the three shelves are overwritten.
    expect(config).toEqual({
      name: 'sales-pivot-table',
      rows_per_page: 25,
      format_cells: { foo: 1 },
      columns: ['${ref(s).region}'],
      rows: ['${ref(s).category}'],
      values: ['sum(${ref(s).revenue})'],
    });
  });

  test('commitWorkspacePivotDraft strips `data` from a data-backed table (data + pivot shelves cannot coexist)', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        tables: [
          {
            name: 'sales-pivot-table',
            config: {
              name: 'sales-pivot-table',
              data: '${ref(sales_data)}',
              rows_per_page: 25,
            },
          },
        ],
        workspacePivotDraft: {
          tableName: 'sales-pivot-table',
          columns: ['${ref(s).region}'],
          rows: [],
          values: ['sum(${ref(s).revenue})'],
        },
      });
    });
    await act(async () => {
      await useStore.getState().commitWorkspacePivotDraft();
    });
    const [, config] = saveTable.mock.calls[0];
    // The backend rejects `data` coexisting with columns/rows/values — the
    // committed pivot config must be columns-based only.
    expect(config).not.toHaveProperty('data');
    expect(config.rows_per_page).toBe(25);
    expect(config.columns).toEqual(['${ref(s).region}']);
  });

  test('commitWorkspacePivotDraft returns failure when there is no draft', async () => {
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraft();
    });
    expect(result.success).toBe(false);
  });

  test('commitWorkspacePivotDraft tolerates a store with no `tables` collection at all', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        tables: undefined,
        workspacePivotDraft: { tableName: 'ghost-table', columns: [], rows: [], values: [] },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraft();
    });
    expect(result).toEqual({ success: true });
    // No matching record at all (not even an empty `tables` list) — the merge
    // starts from `{}` rather than throwing on a missing `.config`.
    expect(saveTable).toHaveBeenCalledWith('ghost-table', expect.objectContaining({ name: 'ghost-table' }));
  });

  test('commitWorkspacePivotDraft merges onto `{}` when the table name has no matching record yet', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        tables: [{ name: 'unrelated-table', config: { name: 'unrelated-table' } }],
        workspacePivotDraft: {
          tableName: 'brand-new-table',
          columns: ['${ref(s).region}'],
          rows: [],
          values: [],
        },
      });
    });
    await act(async () => {
      await useStore.getState().commitWorkspacePivotDraft();
    });
    expect(saveTable).toHaveBeenCalledWith(
      'brand-new-table',
      expect.objectContaining({ name: 'brand-new-table', columns: ['${ref(s).region}'] })
    );
  });

  test('commitWorkspacePivotDraft merges onto the BARE record when it carries no `.config` envelope', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        // A bare (un-enveloped) record — `rows_per_page` sits directly on it,
        // not under `.config` (VIS-1018's other collection shapes).
        tables: [{ name: 'bare-table', rows_per_page: 50 }],
        workspacePivotDraft: {
          tableName: 'bare-table',
          columns: ['${ref(s).region}'],
          rows: [],
          values: [],
        },
      });
    });
    await act(async () => {
      await useStore.getState().commitWorkspacePivotDraft();
    });
    expect(saveTable).toHaveBeenCalledWith(
      'bare-table',
      expect.objectContaining({ rows_per_page: 50, columns: ['${ref(s).region}'] })
    );
  });

  test('commitWorkspacePivotDraftAsNew saves a uniquely-named new table and opens its tab', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        workspaceTabs: [],
        workspaceActiveTabId: null,
        tables: [
          {
            name: 'sales-pivot-table',
            config: {
              name: 'sales-pivot-table',
              data: '${ref(sales_data)}',
              format_cells: { foo: 1 },
            },
          },
          // The default new name (sales-pivot-table_pivot) is free, so it is used.
        ],
        workspacePivotDraft: {
          tableName: 'sales-pivot-table',
          columns: ['${ref(s).region}'],
          rows: ['${ref(s).category}'],
          values: ['sum(${ref(s).revenue})'],
        },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result.success).toBe(true);
    expect(result.name).toBe('sales-pivot-table_pivot');
    expect(saveTable).toHaveBeenCalledTimes(1);
    const [name, config] = saveTable.mock.calls[0];
    expect(name).toBe('sales-pivot-table_pivot');
    // New table carries forward the display config + the draft shelves under
    // the fresh name — but NOT `data` (the backend rejects `data` coexisting
    // with columns/rows/values; the shelves' refs bind the parent instead).
    expect(config).toEqual({
      format_cells: { foo: 1 },
      name: 'sales-pivot-table_pivot',
      columns: ['${ref(s).region}'],
      rows: ['${ref(s).category}'],
      values: ['sum(${ref(s).revenue})'],
    });
    expect(config).not.toHaveProperty('data');
    // The new table is opened as a workspace tab.
    const tabs = useStore.getState().workspaceTabs;
    expect(tabs.some(t => t.type === 'table' && t.name === 'sales-pivot-table_pivot')).toBe(
      true
    );
  });

  test('commitWorkspacePivotDraftAsNew disambiguates against existing names', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        workspaceTabs: [],
        tables: [
          { name: 'sales-pivot-table', config: { name: 'sales-pivot-table' } },
          { name: 'sales-pivot-table_pivot', config: { name: 'sales-pivot-table_pivot' } },
        ],
        workspacePivotDraft: {
          tableName: 'sales-pivot-table',
          columns: ['${ref(s).region}'],
          rows: [],
          values: [],
        },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    // sales-pivot-table_pivot is taken → _2 suffix.
    expect(result.name).toBe('sales-pivot-table_pivot-2');
  });

  test('commitWorkspacePivotDraftAsNew returns failure when there is no draft', async () => {
    act(() => {
      useStore.setState({ saveTable: jest.fn(), workspacePivotDraft: null });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result.success).toBe(false);
  });

  test('commitWorkspacePivotDraftAsNew tolerates a store with no `tables` collection at all', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        tables: undefined,
        workspaceTabs: [],
        workspacePivotDraft: { tableName: null, columns: [], rows: [], values: [] },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result.success).toBe(true);
    // No source tableName at all → the generic base name, not `<name>_pivot`.
    expect(result.name).toBe('pivot_table');
  });

  test('commitWorkspacePivotDraftAsNew carries forward a BARE source record\'s rows_per_page/format_cells (no `.config` envelope)', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        workspaceTabs: [],
        tables: [{ name: 'source-table', rows_per_page: 25, format_cells: { a: 1 } }],
        workspacePivotDraft: {
          tableName: 'source-table',
          columns: ['${ref(s).region}'],
          rows: [],
          values: [],
        },
      });
    });
    await act(async () => {
      await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    const [, config] = saveTable.mock.calls[0];
    expect(config.rows_per_page).toBe(25);
    expect(config.format_cells).toEqual({ a: 1 });
  });

  test('commitWorkspacePivotDraftAsNew opens the new tab only when saveTable actually succeeds', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: false, error: 'rejected' }));
    const openWorkspaceTab = jest.fn();
    act(() => {
      useStore.setState({
        saveTable,
        openWorkspaceTab,
        workspaceTabs: [],
        tables: [{ name: 'src', config: { name: 'src' } }],
        workspacePivotDraft: { tableName: 'src', columns: [], rows: [], values: [] },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result.success).toBe(false);
    expect(openWorkspaceTab).not.toHaveBeenCalled();
  });

  test('commitWorkspacePivotDraftAsNew still returns a name-tagged result when saveTable resolves with no result object at all', async () => {
    const saveTable = jest.fn(() => Promise.resolve(undefined));
    const openWorkspaceTab = jest.fn();
    act(() => {
      useStore.setState({
        saveTable,
        openWorkspaceTab,
        workspaceTabs: [],
        tables: [{ name: 'src', config: { name: 'src' } }],
        workspacePivotDraft: { tableName: 'src', columns: [], rows: [], values: [] },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result).toEqual({ name: 'src_pivot' });
    expect(openWorkspaceTab).not.toHaveBeenCalled();
  });

  test('commitWorkspacePivotDraftAsNew never throws when openWorkspaceTab is not wired up, even on success', async () => {
    const saveTable = jest.fn(() => Promise.resolve({ success: true }));
    act(() => {
      useStore.setState({
        saveTable,
        openWorkspaceTab: undefined,
        workspaceTabs: [],
        tables: [{ name: 'src', config: { name: 'src' } }],
        workspacePivotDraft: { tableName: 'src', columns: [], rows: [], values: [] },
      });
    });
    let result;
    await act(async () => {
      result = await useStore.getState().commitWorkspacePivotDraftAsNew();
    });
    expect(result.success).toBe(true);
  });
});

describe('pending model fields', () => {
  beforeEach(() => {
    act(() => useStore.setState({ workspaceModelPendingFields: [] }));
  });

  it('queues a field per model and hands back only that model', () => {
    const { queueWorkspaceModelField, takeWorkspaceModelFields } = useStore.getState();
    act(() => {
      queueWorkspaceModelField('orders', { name: 'total', expression: 'SUM(a)', type: 'metric' });
      queueWorkspaceModelField('users', { name: 'n', expression: 'name', type: 'dimension' });
    });

    let taken;
    act(() => {
      taken = takeWorkspaceModelFields('orders');
    });

    expect(taken).toEqual([{ model: 'orders', name: 'total', expression: 'SUM(a)', type: 'metric' }]);
    expect(useStore.getState().workspaceModelPendingFields).toEqual([
      { model: 'users', name: 'n', expression: 'name', type: 'dimension' },
    ]);
  });

  it('ignores a field without a model or a name', () => {
    act(() => {
      useStore.getState().queueWorkspaceModelField(null, { name: 'x' });
      useStore.getState().queueWorkspaceModelField('orders', { expression: 'x' });
    });
    expect(useStore.getState().workspaceModelPendingFields).toEqual([]);
  });
});

describe('workspace live values', () => {
  beforeEach(() => {
    act(() => useStore.setState({ workspaceLiveValues: {} }));
  });

  it('keeps one entry per type and name', () => {
    act(() => {
      useStore.getState().setWorkspaceLiveValues('model', 'orders', { sql: 'a' });
      useStore.getState().setWorkspaceLiveValues('metric', 'orders', { expression: 'b' });
    });
    expect(useStore.getState().workspaceLiveValues).toEqual({
      'model:orders': { sql: 'a' },
      'metric:orders': { expression: 'b' },
    });
  });

  it('clears only the named entry', () => {
    act(() => {
      useStore.getState().setWorkspaceLiveValues('model', 'orders', { sql: 'a' });
      useStore.getState().setWorkspaceLiveValues('model', 'users', { sql: 'b' });
      useStore.getState().clearWorkspaceLiveValues('model', 'orders');
    });
    expect(useStore.getState().workspaceLiveValues).toEqual({ 'model:users': { sql: 'b' } });
  });

  it('ignores an entry with no type or name', () => {
    act(() => useStore.getState().setWorkspaceLiveValues('model', '', { sql: 'a' }));
    expect(useStore.getState().workspaceLiveValues).toEqual({});
  });
});
