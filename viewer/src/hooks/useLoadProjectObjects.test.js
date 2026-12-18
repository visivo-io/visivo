import { renderHook } from '@testing-library/react';
import useStore from '../stores/store';
import useLoadProjectObjects from './useLoadProjectObjects';

const LISTS = [
  'fetchSources',
  'fetchModels',
  'fetchDimensions',
  'fetchMetrics',
  'fetchRelations',
  'fetchInsights',
  'fetchInputs',
  'fetchMarkdowns',
  'fetchCharts',
  'fetchTables',
  'fetchDashboards',
];

describe('useLoadProjectObjects', () => {
  let original;

  beforeEach(() => {
    original = useStore.getState();
    const fetchers = Object.fromEntries(LISTS.map(name => [name, jest.fn().mockResolvedValue()]));
    useStore.setState(fetchers);
  });

  afterEach(() => {
    useStore.setState(original, true);
  });

  it('loads every list lineage draws from, once', () => {
    const { rerender, unmount } = renderHook(() => useLoadProjectObjects());
    rerender();
    unmount();

    LISTS.forEach(name => {
      expect(useStore.getState()[name]).toHaveBeenCalledTimes(1);
    });
  });

  it('still asks for the other lists when one fails', async () => {
    useStore.setState({ fetchModels: jest.fn().mockRejectedValue(new Error('down')) });

    const { unmount } = renderHook(() => useLoadProjectObjects());
    await Promise.resolve();
    unmount();

    expect(useStore.getState().fetchDashboards).toHaveBeenCalledTimes(1);
  });
});
