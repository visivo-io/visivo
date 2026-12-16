import { renderHook, act } from '@testing-library/react';
import { useAdaptiveColumnSizing } from './useAdaptiveColumnSizing';
import { headerFitWidth, minColumnWidth, COLUMN_TYPES } from '../duckdb/schemaUtils';

// Mock ResizeObserver: capture the most recent callback so tests can drive
// width changes synchronously.
let capturedCallback = null;

beforeEach(() => {
  capturedCallback = null;
  global.ResizeObserver = class {
    constructor(cb) {
      capturedCallback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const fireResize = width => {
  if (!capturedCallback) return;
  act(() => {
    capturedCallback([{ contentRect: { width } }]);
  });
};

const makeColumns = (n, namePrefix = 'col') =>
  Array.from({ length: n }, (_, i) => ({
    name: `${namePrefix}${i}`,
    displayName: `${namePrefix} ${i}`,
    normalizedType: 'string',
    duckdbType: 'VARCHAR',
  }));

const makeRef = () => {
  const ref = { current: document.createElement('div') };
  return ref;
};

describe('useAdaptiveColumnSizing', () => {
  it('starts with empty sizing and not compressed before container width is measured', () => {
    const cols = makeColumns(3);
    const ref = makeRef();
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, ref));
    expect(result.current.columnSizing).toEqual({});
    expect(result.current.isCompressed).toBe(false);
  });

  it('applies natural sizing when container is wide enough', () => {
    const cols = makeColumns(3);
    const ref = makeRef();
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, ref));

    // Plenty of room
    fireResize(5000);

    expect(result.current.isCompressed).toBe(false);
    for (const col of cols) {
      const expected = headerFitWidth(col);
      expect(result.current.columnSizing[col.name]).toBe(expected);
    }
  });

  it('keeps every column wide enough for its header when they overflow the container', () => {
    const cols = makeColumns(10, 'very_long_column_name_that_forces_wide_columns');
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, makeRef()));

    fireResize(800);

    expect(result.current.isCompressed).toBe(true);
    for (const col of cols) {
      expect(result.current.columnSizing[col.name]).toBe(headerFitWidth(col));
    }
    const total = Object.values(result.current.columnSizing).reduce((s, w) => s + w, 0);
    expect(total).toBeGreaterThan(800);
  });

  it('adds room for the error icon on a failing column', () => {
    const cols = [
      { name: 'ok', displayName: 'x_rounded', normalizedType: 'number' },
      { name: 'bad', displayName: 'x_rounded', normalizedType: 'number', computedError: 'boom' },
    ];
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, makeRef()));
    fireResize(200);
    expect(result.current.columnSizing.bad).toBeGreaterThan(result.current.columnSizing.ok);
  });

  it('keeps manually-resized columns at their dragged width when the container shrinks', () => {
    const cols = makeColumns(4);
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, makeRef()));

    fireResize(1000);

    act(() => {
      result.current.setColumnSizingInfo({ isResizingColumn: 'col1' });
    });
    act(() => {
      result.current.setColumnSizing(prev => ({ ...prev, col1: 90 }));
    });
    act(() => {
      result.current.setColumnSizingInfo({ isResizingColumn: false });
    });

    fireResize(400);

    expect(result.current.columnSizing.col1).toBe(90);
    expect(result.current.columnSizing.col0).toBe(headerFitWidth(cols[0]));
  });

  it('does not override columnSizing while a resize is in progress', () => {
    const cols = makeColumns(3);
    const ref = makeRef();
    const { result } = renderHook(() => useAdaptiveColumnSizing(cols, ref));

    fireResize(1000);

    act(() => {
      result.current.setColumnSizingInfo({ isResizingColumn: 'col0' });
    });

    const beforeSize = result.current.columnSizing.col0;

    act(() => {
      result.current.setColumnSizing(prev => ({ ...prev, col0: beforeSize + 75 }));
    });

    // Container resize while drag is active — should not stomp on the drag value.
    fireResize(900);

    expect(result.current.columnSizing.col0).toBe(beforeSize + 75);
  });

  it('resets manual tracking when the column list changes', () => {
    const initial = makeColumns(3);
    const ref = makeRef();
    const { result, rerender } = renderHook(
      ({ columns }) => useAdaptiveColumnSizing(columns, ref),
      { initialProps: { columns: initial } }
    );

    fireResize(1000);

    // Mark col0 as manual + dragged
    act(() => {
      result.current.setColumnSizingInfo({ isResizingColumn: 'col0' });
    });
    act(() => {
      result.current.setColumnSizing(prev => ({ ...prev, col0: 300 }));
    });
    act(() => {
      result.current.setColumnSizingInfo({ isResizingColumn: false });
    });

    expect(result.current.columnSizing.col0).toBe(300);

    // Simulate a different table loading (different column set).
    const replacement = makeColumns(2, 'other');
    rerender({ columns: replacement });

    fireResize(1000);

    // Manual set is reset; sizing reflects the new columns only.
    expect(result.current.columnSizing).not.toHaveProperty('col0');
    expect(result.current.columnSizing).toHaveProperty('other0');
    expect(result.current.columnSizing).toHaveProperty('other1');
  });

  it('keeps date and timestamp columns wide enough for their values', () => {
    const columns = [
      { name: 'day', displayName: 'day', normalizedType: COLUMN_TYPES.DATE },
      { name: 'at', displayName: 'at', normalizedType: COLUMN_TYPES.TIMESTAMP },
    ];
    const { result } = renderHook(() => useAdaptiveColumnSizing(columns, makeRef()));
    fireResize(100);
    expect(result.current.columnSizing.day).toBe(minColumnWidth(COLUMN_TYPES.DATE));
    expect(result.current.columnSizing.at).toBe(minColumnWidth(COLUMN_TYPES.TIMESTAMP));
  });
});
