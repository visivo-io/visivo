import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Lineage from './Lineage';
import useStore from '../../../stores/store';
import { useLineageDag, computeLayout } from './useLineageDag';

// Mock the store
jest.mock('../../../stores/store');

// Mock the useLineageDag hook
jest.mock('./useLineageDag');

// Mock the computeLayout function to avoid dagre issues in tests
jest.mock('./useLineageDag', () => ({
  useLineageDag: jest.fn(),
  computeLayout: jest.fn((nodes, edges, fixedNode) => {
    // In tests, just return nodes with dummy positions
    return nodes.map((node, index) => ({
      ...node,
      position: { x: index * 200, y: 100 },
    }));
  }),
}));

// Mock reactflow
jest.mock('reactflow', () => {
  const ReactMock = require('react');
  // A stand-in for the React Flow instance the real component hands back via
  // `onInit`. Lineage drives the camera through it, so exposing it is what
  // makes the framing behaviour assertable at all.
  const instance = {
    setCenter: jest.fn(),
    fitView: jest.fn(),
    getZoom: jest.fn(() => 1),
  };
  global.__mockFlowInstance = instance;
  const MockReactFlow = props => {
    const { nodes, edges, onNodeClick, onInit, children } = props;
    global.__lastFlowProps = props;
    ReactMock.useEffect(() => {
      if (onInit) onInit(instance);
    }, [onInit]);
    return (
    <div data-testid="react-flow">
      {nodes.map(node => (
        <div
          key={node.id}
          data-testid={`node-${node.id}`}
          onClick={e => onNodeClick && onNodeClick(e, node)}
        >
          {node.data.label}
        </div>
      ))}
      {edges.map(edge => (
        <div key={edge.id} data-testid={`edge-${edge.id}`}>
          {edge.source} -&gt; {edge.target}
        </div>
      ))}
      {children}
    </div>
    );
  };
  MockReactFlow.displayName = 'MockReactFlow';
  return {
    __esModule: true,
    default: MockReactFlow,
    Background: () => <div data-testid="background" />,
    Controls: () => <div data-testid="controls" />,
    MiniMap: () => <div data-testid="minimap" />,
    addEdge: jest.fn(),
    applyEdgeChanges: jest.fn(),
  };
});

// Mock react-icons
jest.mock('react-icons/md', () => ({
  MdOutlineZoomOutMap: () => <span data-testid="zoom-icon" />,
}));

// Mock Material UI icons
jest.mock('@mui/icons-material/Storage', () => () => <span data-testid="storage-icon" />);
jest.mock('@mui/icons-material/TableChart', () => () => <span data-testid="table-icon" />);
jest.mock('@mui/icons-material/Add', () => () => <span data-testid="add-icon" />);
jest.mock('@mui/icons-material/Close', () => () => <span data-testid="close-icon" />);

describe('Lineage', () => {
  const mockFetchSources = jest.fn();
  const mockFetchModels = jest.fn();
  const mockFetchDimensions = jest.fn();
  const mockFetchMetrics = jest.fn();
  const mockFetchRelations = jest.fn();
  const mockFetchInsights = jest.fn();
  const mockFetchMarkdowns = jest.fn();
  const mockFetchCharts = jest.fn();
  const mockFetchTables = jest.fn();
  const mockFetchDashboards = jest.fn();
  const mockFetchInputs = jest.fn();
  const mockFetchDefaults = jest.fn();
  const mockSaveModel = jest.fn();

  const defaultStoreState = {
    sources: [],
    fetchSources: mockFetchSources,
    sourcesError: null,
    models: [],
    fetchModels: mockFetchModels,
    saveModel: mockSaveModel,
    dimensions: [],
    fetchDimensions: mockFetchDimensions,
    metrics: [],
    fetchMetrics: mockFetchMetrics,
    relations: [],
    fetchRelations: mockFetchRelations,
    insights: [],
    fetchInsights: mockFetchInsights,
    markdowns: [],
    fetchMarkdowns: mockFetchMarkdowns,
    charts: [],
    fetchCharts: mockFetchCharts,
    tables: [],
    fetchTables: mockFetchTables,
    dashboards: [],
    fetchDashboards: mockFetchDashboards,
    inputs: [],
    fetchInputs: mockFetchInputs,
    defaults: null,
    fetchDefaults: mockFetchDefaults,
  };

  const emptyDagData = {
    nodes: [],
    edges: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();

    // Make all fetch functions return resolved promises
    mockFetchSources.mockResolvedValue();
    mockFetchModels.mockResolvedValue();
    mockFetchDimensions.mockResolvedValue();
    mockFetchMetrics.mockResolvedValue();
    mockFetchRelations.mockResolvedValue();
    mockFetchInsights.mockResolvedValue();
    mockFetchMarkdowns.mockResolvedValue();
    mockFetchCharts.mockResolvedValue();
    mockFetchTables.mockResolvedValue();
    mockFetchDashboards.mockResolvedValue();
    mockFetchInputs.mockResolvedValue();
    mockFetchDefaults.mockResolvedValue();

    useStore.mockImplementation(selector => {
      if (typeof selector === 'function') {
        return selector(defaultStoreState);
      }
      return defaultStoreState;
    });
    useLineageDag.mockReturnValue(emptyDagData);
  });

  it('renders empty state when no sources or models exist', async () => {
    render(<Lineage />);

    expect(await screen.findByText('No sources or models yet')).toBeInTheDocument();
    expect(
      screen.getByText('Click the + button to create your first source or model')
    ).toBeInTheDocument();
  });

  describe('read-only (a dist bundle)', () => {
    it('cannot connect or delete edges', async () => {
      render(<Lineage readOnly />);
      await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument());

      expect(global.__lastFlowProps.onConnect).toBeUndefined();
      expect(global.__lastFlowProps.onEdgesDelete).toBeUndefined();
      expect(global.__lastFlowProps.nodesConnectable).toBe(false);
      expect(global.__lastFlowProps.deleteKeyCode).toBeNull();
    });

    it('does not invite the reader to create objects', async () => {
      render(<Lineage readOnly />);

      expect(await screen.findByText('No sources or models yet')).toBeInTheDocument();
      expect(
        screen.queryByText('Click the + button to create your first source or model')
      ).not.toBeInTheDocument();
    });

    it('stays editable by default', async () => {
      render(<Lineage />);
      await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument());

      expect(global.__lastFlowProps.onConnect).toEqual(expect.any(Function));
      expect(global.__lastFlowProps.nodesConnectable).toBe(true);
    });
  });

  it('finishes loading when one list cannot be fetched', async () => {
    mockFetchDefaults.mockRejectedValue(new Error('not available in dist'));

    render(<Lineage />);

    await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument());
  });

  it('fetches all object types on mount', async () => {
    render(<Lineage />);

    // Wait for initial load to complete to avoid act warnings
    await waitFor(() => {
      expect(mockFetchSources).toHaveBeenCalled();
    });

    expect(mockFetchModels).toHaveBeenCalled();
    expect(mockFetchDimensions).toHaveBeenCalled();
    expect(mockFetchMetrics).toHaveBeenCalled();
    expect(mockFetchRelations).toHaveBeenCalled();
  });

  it('displays loading state before initial load completes', async () => {
    render(<Lineage />);

    // Loading shows immediately because initialLoadDone starts as false
    expect(screen.getByText('Loading...')).toBeInTheDocument();

    // Wait for load to complete to avoid act warnings
    await waitFor(() => {
      expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    });
  });

  it('displays error state when sources fail to load', async () => {
    useStore.mockImplementation(selector => {
      const state = { ...defaultStoreState, sourcesError: 'Failed to fetch sources' };
      return typeof selector === 'function' ? selector(state) : state;
    });

    render(<Lineage />);

    expect(screen.getByText(/Failed to fetch sources/)).toBeInTheDocument();

    // Wait for any async updates to complete to avoid act warnings
    await waitFor(() => {
      expect(mockFetchSources).toHaveBeenCalled();
    });
  });

  it('renders nodes from useLineageDag', async () => {
    useLineageDag.mockReturnValue({
      nodes: [
        { id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } },
        { id: 'model-users', data: { label: 'users', name: 'users', objectType: 'model' } },
      ],
      edges: [{ id: 'edge-1', source: 'source-db', target: 'model-users' }],
    });

    render(<Lineage />);

    expect(await screen.findByTestId('node-source-db')).toBeInTheDocument();
    expect(screen.getByTestId('node-model-users')).toBeInTheDocument();
    expect(screen.getByTestId('edge-edge-1')).toBeInTheDocument();
  });

  it('has selector input for filtering nodes', async () => {
    useLineageDag.mockReturnValue({
      nodes: [
        { id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } },
        { id: 'model-users', data: { label: 'users', name: 'users', objectType: 'model' } },
      ],
      edges: [],
    });

    render(<Lineage />);

    const input = screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'");
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('');

    // Wait for async updates to complete
    await waitFor(() => {
      expect(mockFetchSources).toHaveBeenCalled();
    });
  });

  it('clears the selector when "Show full project" is clicked', async () => {
    useLineageDag.mockReturnValue({
      nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
      edges: [],
    });

    const user = userEvent.setup();
    render(<Lineage />);

    const input = screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'");

    // Type something in the selector
    await user.type(input, 'source-db');
    expect(input.value).toBe('source-db');

    // One reset for both narrowing mechanisms — this replaced `Clear`, which
    // only emptied the input and left a host-supplied scope in place.
    fireEvent.click(screen.getByTestId('lineage-show-full-project'));

    expect(input.value).toBe('');
  });

  it('disables "Show full project" when the DAG is already the whole project', async () => {
    useLineageDag.mockReturnValue({
      nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
      edges: [],
    });

    const user = userEvent.setup();
    render(<Lineage />);

    expect(screen.getByTestId('lineage-show-full-project')).toBeDisabled();

    await user.type(
      screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'"),
      'source-db'
    );

    expect(screen.getByTestId('lineage-show-full-project')).toBeEnabled();
  });

  it('calls onResetScope so a host-derived scope widens too', async () => {
    useLineageDag.mockReturnValue({
      nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
      edges: [],
    });
    const onResetScope = jest.fn();

    render(<Lineage scopeSelector="+db+" onResetScope={onResetScope} />);

    fireEvent.click(screen.getByTestId('lineage-show-full-project'));

    expect(onResetScope).toHaveBeenCalled();
  });

  it('shows no matching objects message when selector matches nothing', async () => {
    useLineageDag.mockReturnValue({
      nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
      edges: [],
    });

    const user = userEvent.setup();
    render(<Lineage />);

    // Wait for initial load to complete
    await screen.findByTestId('node-source-db');

    const input = screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'");

    // Type a selector that doesn't match anything
    await user.type(input, 'nonexistent');

    expect(screen.getByText('No matching objects')).toBeInTheDocument();
    expect(screen.getByText('Try a different selector or click Clear')).toBeInTheDocument();
  });

  it('filters nodes based on selector', async () => {
    useLineageDag.mockReturnValue({
      nodes: [
        { id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } },
        { id: 'model-users', data: { label: 'users', name: 'users', objectType: 'model' } },
      ],
      edges: [],
    });

    const user = userEvent.setup();
    render(<Lineage />);

    // Wait for initial load, then both nodes should be visible
    expect(await screen.findByTestId('node-source-db')).toBeInTheDocument();
    expect(screen.getByTestId('node-model-users')).toBeInTheDocument();

    const input = screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'");

    // Type a selector to filter to just the source
    await user.type(input, 'db');

    // Only source-db should be visible
    expect(screen.getByTestId('node-source-db')).toBeInTheDocument();
    expect(screen.queryByTestId('node-model-users')).not.toBeInTheDocument();
  });

  it('filters to node dependencies when node is clicked', async () => {
    const mockSource = { name: 'db', type: 'sqlite' };
    const mockModel = { name: 'users', sql: 'SELECT * FROM users' };

    useLineageDag.mockReturnValue({
      nodes: [
        { id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source', source: mockSource } },
        { id: 'model-users', data: { label: 'users', name: 'users', objectType: 'model', model: mockModel } },
      ],
      edges: [],
    });

    render(<Lineage />);

    // Wait for initial load
    await screen.findByTestId('node-source-db');

    // Click the source node
    fireEvent.click(screen.getByTestId('node-source-db'));

    // Should update the selector to show dependencies
    const input = screen.getByPlaceholderText("e.g., 'source_name', 'model_name', or '+name+'");
    await waitFor(() => {
      expect(input.value).toBe('+db+');
    });
  });

  it('node click round-trips to the host instead of opening an edit popout', async () => {
    const mockSource = { name: 'db', type: 'sqlite' };
    useLineageDag.mockReturnValue({
      nodes: [
        { id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source', source: mockSource } },
      ],
      edges: [],
    });
    const onNodeSelect = jest.fn();

    render(<Lineage scopeSelector="*" onNodeSelect={onNodeSelect} />);
    fireEvent.click(await screen.findByTestId('node-source-db'));

    await waitFor(() =>
      expect(onNodeSelect).toHaveBeenCalledWith({ type: 'source', name: 'db' })
    );
    // The legacy in-canvas EditPanel popout is gone — the persistent right
    // rail (driven by the host's selection) is the only edit surface.
    expect(screen.queryByTestId('edit-panel')).not.toBeInTheDocument();
  });

  it('renders ReactFlow with proper structure', async () => {
    useLineageDag.mockReturnValue({
      nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
      edges: [],
    });

    render(<Lineage />);

    expect(screen.getByTestId('react-flow')).toBeInTheDocument();
    expect(screen.getByTestId('background')).toBeInTheDocument();
    expect(screen.getByTestId('controls')).toBeInTheDocument();
    expect(screen.getByTestId('minimap')).toBeInTheDocument();

    // Wait for async updates to complete to avoid act warnings
    await waitFor(() => {
      expect(mockFetchSources).toHaveBeenCalled();
    });
  });

  describe('embedded mode (scopeSelector provided)', () => {
    it('does NOT re-fetch the collections the host route already loaded', async () => {
      useLineageDag.mockReturnValue({
        nodes: [{ id: 'source-db', data: { label: 'db', name: 'db', objectType: 'source' } }],
        edges: [],
      });

      render(<Lineage scopeSelector="*" />);

      // The DAG renders immediately from the host-populated store.
      expect(await screen.findByTestId('node-source-db')).toBeInTheDocument();

      // None of the host-preloaded fetchers fire again.
      expect(mockFetchSources).not.toHaveBeenCalled();
      expect(mockFetchModels).not.toHaveBeenCalled();
      expect(mockFetchCharts).not.toHaveBeenCalled();
      expect(mockFetchInsights).not.toHaveBeenCalled();
    });

    it('lazily fills dashboards + defaults (slices the route does not preload) only when empty', async () => {
      render(<Lineage scopeSelector="*" />);

      await waitFor(() => {
        expect(mockFetchDashboards).toHaveBeenCalledTimes(1);
      });
      expect(mockFetchDefaults).toHaveBeenCalledTimes(1);
    });

    it('does not fetch dashboards/defaults when those slices are already populated', async () => {
      useStore.mockImplementation(selector => {
        const state = {
          ...defaultStoreState,
          dashboards: [{ name: 'd1' }],
          defaults: { source_name: 's' },
        };
        return typeof selector === 'function' ? selector(state) : state;
      });

      render(<Lineage scopeSelector="*" />);

      await waitFor(() => {
        expect(screen.getByTestId('react-flow')).toBeInTheDocument();
      });
      expect(mockFetchDashboards).not.toHaveBeenCalled();
      expect(mockFetchDefaults).not.toHaveBeenCalled();
    });
  });
});


describe('framing and node pinning (VIS-1213 follow-ups)', () => {
  const NODES = [
    { id: 'model-a', data: { label: 'a', name: 'a', objectType: 'model' } },
    { id: 'model-b', data: { label: 'b', name: 'b', objectType: 'model' } },
  ];

  beforeEach(() => {
    useLineageDag.mockReturnValue({ nodes: NODES, edges: [] });
    global.__mockFlowInstance.setCenter.mockClear();
    global.__mockFlowInstance.fitView.mockClear();
    computeLayout.mockClear();
  });

  test('a selector naming an object pans to it instead of fitting the graph', async () => {
    render(<Lineage scopeSelector="+b+" />);

    await waitFor(() => {
      expect(global.__mockFlowInstance.setCenter).toHaveBeenCalled();
    });
    expect(global.__mockFlowInstance.fitView).not.toHaveBeenCalled();
  });

  test('an unscoped selector fits the whole graph — there is no subject to centre on', async () => {
    render(<Lineage scopeSelector="*" />);

    await waitFor(() => {
      expect(global.__mockFlowInstance.fitView).toHaveBeenCalled();
    });
    expect(global.__mockFlowInstance.setCenter).not.toHaveBeenCalled();
  });

  test('panning keeps the zoom the user chose', async () => {
    global.__mockFlowInstance.getZoom.mockReturnValue(2.5);
    render(<Lineage scopeSelector="+b+" />);

    await waitFor(() => {
      expect(global.__mockFlowInstance.setCenter).toHaveBeenCalled();
    });
    const [, , opts] = global.__mockFlowInstance.setCenter.mock.calls[0];
    expect(opts.zoom).toBe(2.5);
    global.__mockFlowInstance.getZoom.mockReturnValue(1);
  });

  test("the clicked node stays pinned when the host echoes the click back as a new scope", () => {
    // The click tells the host, the host opens a tab, the scope re-derives and
    // arrives back as a new `scopeSelector`. That echo used to clear the pin
    // the click had just set, so dagre re-laid the graph and the node moved out
    // from under the user.
    // Start unscoped so every node is on screen and clickable.
    const { rerender } = render(<Lineage scopeSelector="*" />);

    fireEvent.click(screen.getByTestId('node-model-b'));
    rerender(<Lineage scopeSelector="+b+" />);

    const fixedNodes = computeLayout.mock.calls.map(call => call[2]);
    expect(fixedNodes[fixedNodes.length - 1]).toEqual(
      expect.objectContaining({ id: 'model-b' })
    );
  });

  test('a scope change the user did NOT cause still releases the pin', () => {
    // Navigating elsewhere should lay the new graph out freely; only the click's
    // own echo is exempt.
    const { rerender } = render(<Lineage scopeSelector="*" />);

    fireEvent.click(screen.getByTestId('node-model-b'));
    rerender(<Lineage scopeSelector="+somewhere-else+" />);

    const fixedNodes = computeLayout.mock.calls.map(call => call[2]);
    expect(fixedNodes[fixedNodes.length - 1]).toBeNull();
  });
});
