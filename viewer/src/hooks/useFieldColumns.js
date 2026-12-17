import { useEffect, useRef, useState } from 'react';
import { useDuckDB } from '../contexts/DuckDBContext';
import {
  computeFieldColumns,
  dropTable,
  loadRowsIntoTable,
  translateFieldColumns,
} from '../duckdb/fieldColumns';

let tableCounter = 0;

/**
 * Add `fields` ({ name, expression, type, sourceDialect }) to a query result as
 * columns, evaluated in DuckDB-WASM. Returns the base result unchanged while
 * there are no fields or no DuckDB.
 */
export default function useFieldColumns(result, fields) {
  const db = useDuckDB();
  const [state, setState] = useState({ result: null, failedColumns: {}, computing: false });
  const versionRef = useRef(0);
  const tableRef = useRef(null);
  const fieldsKey = JSON.stringify(fields || []);

  useEffect(() => {
    const parsedFields = JSON.parse(fieldsKey);
    const rows = result?.rows || result?.data;
    versionRef.current += 1;
    const version = versionRef.current;
    if (!db || !rows?.length || parsedFields.length === 0) {
      setState({ result: null, failedColumns: {}, computing: false });
      return;
    }
    setState(prev => ({ ...prev, computing: true }));
    (async () => {
      try {
        tableCounter += 1;
        const tableName = `model_preview_${tableCounter}`;
        await dropTable(db, tableRef.current);
        await loadRowsIntoTable(db, tableName, rows);
        tableRef.current = tableName;
        const translated = await translateFieldColumns(parsedFields);
        const enriched = await computeFieldColumns(db, tableName, translated);
        if (version !== versionRef.current) return;
        setState({ result: enriched, failedColumns: enriched.failedColumns, computing: false });
      } catch (err) {
        if (version !== versionRef.current) return;
        const message = err?.message || String(err);
        setState({
          result: null,
          failedColumns: Object.fromEntries(parsedFields.map(f => [f.name, message])),
          computing: false,
        });
      }
    })();
  }, [db, result, fieldsKey]);

  useEffect(
    () => () => {
      dropTable(db, tableRef.current);
    },
    [db]
  );

  return state;
}
