import { useEffect, useMemo, useRef, useState } from 'react';
import { headerFitWidth } from '../duckdb/schemaUtils';

/**
 * Column sizing for DataTable. Each column starts wide enough to show its whole
 * header label; when the columns are wider than the container, the table scrolls
 * sideways rather than cutting labels short. A column the user has dragged keeps
 * its dragged width.
 *
 * @param {Array} columns - Column metadata (name, displayName, normalizedType, computedError)
 * @param {Object} containerRef - Ref to the scrollable parent element
 * @returns {Object} { columnSizing, setColumnSizing, columnSizingInfo,
 *   setColumnSizingInfo, isCompressed, naturalSizing }
 */
export function useAdaptiveColumnSizing(columns, containerRef) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [columnSizing, setColumnSizing] = useState({});
  const [columnSizingInfo, setColumnSizingInfo] = useState({});
  const manualSetRef = useRef(new Set());
  const lastColumnsRef = useRef(columns);

  // Reset manual tracking + sizing when the column list itself changes
  // (different table loaded, schema change). Compare by stable column ids.
  useEffect(() => {
    const prevIds = lastColumnsRef.current.map(c => c.name).join('|');
    const nextIds = columns.map(c => c.name).join('|');
    if (prevIds !== nextIds) {
      manualSetRef.current = new Set();
      setColumnSizing({});
      lastColumnsRef.current = columns;
    }
  }, [columns]);

  // Track whichever column is currently being dragged so we can stamp it
  // as manual once the drag completes.
  useEffect(() => {
    const colId = columnSizingInfo.isResizingColumn;
    if (colId) {
      manualSetRef.current.add(colId);
    }
  }, [columnSizingInfo.isResizingColumn]);

  // Observe container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const w = entry.contentRect?.width ?? 0;
        if (w > 0) setContainerWidth(w);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef]);

  const naturalSizing = useMemo(() => {
    const m = {};
    for (const col of columns) m[col.name] = headerFitWidth(col);
    return m;
  }, [columns]);

  const naturalTotal = useMemo(
    () => Object.values(naturalSizing).reduce((s, w) => s + w, 0),
    [naturalSizing]
  );

  const isCompressed = containerWidth > 0 && naturalTotal > containerWidth;

  // Recompute effective sizing whenever inputs change (skip during drag).
  useEffect(() => {
    if (columnSizingInfo.isResizingColumn) return;
    if (!containerWidth) return;
    if (columns.length === 0) return;

    const manual = manualSetRef.current;
    const next = {};
    for (const col of columns) {
      next[col.name] =
        manual.has(col.name) && columnSizing[col.name] != null
          ? columnSizing[col.name]
          : naturalSizing[col.name];
    }

    let changed = false;
    for (const k of Object.keys(next)) {
      if (next[k] !== columnSizing[k]) {
        changed = true;
        break;
      }
    }
    if (!changed) {
      for (const k of Object.keys(columnSizing)) {
        if (!(k in next)) {
          changed = true;
          break;
        }
      }
    }
    if (changed) setColumnSizing(next);
  }, [
    containerWidth,
    columns,
    naturalSizing,
    columnSizing,
    columnSizingInfo.isResizingColumn,
  ]);

  return {
    columnSizing,
    setColumnSizing,
    columnSizingInfo,
    setColumnSizingInfo,
    isCompressed,
    naturalSizing,
    containerWidth,
    manualColumnIds: manualSetRef.current,
  };
}

