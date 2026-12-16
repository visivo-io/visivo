import { useEffect, useRef, useState, useCallback } from 'react';
import { useDuckDB } from '../contexts/DuckDBContext';
import { getConnection } from '../duckdb/duckdb';
import {
  computeFieldColumns,
  dropTable,
  loadRowsIntoTable,
  translateFieldColumns,
} from '../duckdb/fieldColumns';
import useStore from '../stores/store';
import {
  selectActiveModelQueryResult,
  selectActiveModelComputedColumns,
} from '../stores/explorerStore';

const EXPLORER_TABLE_PREFIX = 'explorer_';

/**
 * Hook that manages DuckDB WASM integration for the Explorer.
 *
 * Single-pipeline architecture:
 * 1. When queryResult or computedColumns change, run the full pipeline
 * 2. Load data into DuckDB table
 * 3. If computed columns exist, translate + compute enriched result
 * 4. Uses a version counter to discard stale results from superseded runs
 */
const useExplorerDuckDB = () => {
  const db = useDuckDB();
  const queryResult = useStore(selectActiveModelQueryResult);
  const computedColumns = useStore(selectActiveModelComputedColumns);
  const setDuckDBLoading = useStore((s) => s.setExplorerDuckDBLoading);
  const setDuckDBError = useStore((s) => s.setExplorerDuckDBError);
  const setEnrichedResult = useStore((s) => s.setActiveModelEnrichedResult);
  const setFailedComputedColumns = useStore((s) => s.setExplorerFailedComputedColumns);

  const versionRef = useRef(0);
  const tableCounterRef = useRef(0);
  const currentTableRef = useRef(null);
  // Reactive mirror of currentTableRef so consumers (column-profile
  // histogram) re-render when the loaded explorer table changes.
  const [currentTable, setCurrentTable] = useState(null);

  useEffect(() => {
    if (!db || !queryResult?.rows?.length || !queryResult?.columns?.length) {
      return;
    }

    versionRef.current += 1;
    const thisVersion = versionRef.current;

    const runPipeline = async () => {
      setDuckDBLoading(true);
      setDuckDBError(null);
      setFailedComputedColumns({});

      try {
        tableCounterRef.current += 1;
        const tableName = `${EXPLORER_TABLE_PREFIX}${tableCounterRef.current}`;
        await dropTable(db, currentTableRef.current);
        await loadRowsIntoTable(db, tableName, queryResult.rows);
        currentTableRef.current = tableName;
        setCurrentTable(tableName);

        if (thisVersion !== versionRef.current) return;

        if (computedColumns.length === 0) {
          setEnrichedResult(null);
          return;
        }

        const translatedColumns = await translateFieldColumns(computedColumns);
        if (thisVersion !== versionRef.current) return;

        const enriched = await computeFieldColumns(db, tableName, translatedColumns);
        if (thisVersion !== versionRef.current) return;

        const failed = enriched.failedColumns;
        if (Object.keys(failed).length > 0) setFailedComputedColumns(failed);

        setEnrichedResult({ ...enriched, failedColumns: Object.keys(failed) });
      } catch (err) {
        if (thisVersion !== versionRef.current) return;
        setDuckDBError(err.message || String(err));
        setEnrichedResult(null);
      } finally {
        if (thisVersion === versionRef.current) {
          setDuckDBLoading(false);
        }
      }
    };

    runPipeline();
  }, [db, queryResult, computedColumns, setEnrichedResult, setDuckDBLoading, setDuckDBError, setFailedComputedColumns]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drop the DuckDB table on unmount to free resources
  useEffect(() => {
    return () => {
      if (currentTableRef.current && db) {
        getConnection(db).then((conn) =>
          conn.query(`DROP TABLE IF EXISTS "${currentTableRef.current}"`).catch(() => {})
        );
      }
    };
  }, [db]);

  // Helper: add a computed column from a metric/dimension definition
  const addComputedFromDefinition = useCallback(
    (item) => {
      if (!item?.name || !item?.config?.expression) return;

      useStore.getState().addActiveModelComputedColumn({
        name: item.name,
        expression: item.config.expression,
        type: item.config.aggregation ? 'metric' : 'dimension',
        sourceDialect: undefined,
      });
    },
    []
  );

  return { addComputedFromDefinition, db, currentTable };
};

export default useExplorerDuckDB;
