import { DataType } from 'apache-arrow';
import { runDuckDBQuery } from './queries';
import { getConnection } from './duckdb';
import { translateExpressions } from '../api/expressions';
import { arrowDateToIso } from './resultProcessing';

/**
 * Add a model's fields (or an exploration's computed columns) to a result as
 * extra columns, evaluated in DuckDB-WASM: a dimension as `expr AS name`, a
 * metric as `expr OVER () AS name`. The explorer and the model preview both
 * use this, so a field looks the same in both tables.
 */

export const fieldSelectPart = col =>
  col.type === 'metric'
    ? `${col.duckdbExpression} OVER () AS "${col.name}"`
    : `${col.duckdbExpression} AS "${col.name}"`;

export const loadRowsIntoTable = async (db, tableName, rows) => {
  const conn = await getConnection(db);
  const tempFile = `${tableName}_${Date.now()}.json`;
  await db.registerFileText(tempFile, JSON.stringify(rows));
  await conn.query(
    `CREATE OR REPLACE TABLE "${tableName}" AS SELECT * FROM read_json_auto('${tempFile}')`
  );
  await db.dropFile(tempFile);
  return conn;
};

export const dropTable = async (db, tableName) => {
  if (!db || !tableName) return;
  try {
    const conn = await getConnection(db);
    await conn.query(`DROP TABLE IF EXISTS "${tableName}"`);
  } catch {
    // The table is scratch space; a failed drop leaves nothing the user sees.
  }
};

export const translateFieldColumns = async (columns, translate = translateExpressions) => {
  const needsTranslation = columns.filter(c => c.sourceDialect);
  if (needsTranslation.length === 0) {
    return columns.map(c => ({ ...c, duckdbExpression: c.expression }));
  }
  const { translations } = await translate(
    needsTranslation.map(c => ({ name: c.name, expression: c.expression, type: c.type })),
    needsTranslation[0].sourceDialect
  );
  const byName = new Map((translations || []).map(t => [t.name, t.duckdb_expression]));
  return columns.map(c => ({ ...c, duckdbExpression: byName.get(c.name) || c.expression }));
};

const temporalFormatter = type => {
  if (DataType.isDate(type)) return value => arrowDateToIso(value).slice(0, 10);
  if (DataType.isTimestamp(type)) return arrowDateToIso;
  return null;
};

const arrowToRows = result => {
  const fields = result.schema.fields;
  const vectors = fields.map((_, i) => result.getChildAt(i));
  const columns = fields.map(f => f.name);
  const formatters = fields.map(f => temporalFormatter(f.type));
  const rows = [];
  for (let r = 0; r < result.numRows; r++) {
    const row = {};
    for (let c = 0; c < fields.length; c++) {
      let value = vectors[c].get(r);
      // toJSON() corrupts HUGEINT/Decimal with extra quoting, so read vectors.
      if (value !== null && value !== undefined && formatters[c]) {
        value = formatters[c](value);
      } else if (typeof value === 'bigint') {
        value = Number(value);
      } else if (value !== null && value !== undefined && typeof value === 'object') {
        const s = String(value);
        const n = Number(s);
        value = !isNaN(n) && s.trim() !== '' ? n : s;
      }
      row[columns[c]] = value;
    }
    rows.push(row);
  }
  return { columns, rows };
};

/**
 * Evaluate `translatedColumns` over `tableName`. A column that fails alone is
 * returned as NULL and named in `failedColumns`, so one bad field does not
 * hide the others.
 */
export const computeFieldColumns = async (db, tableName, translatedColumns) => {
  const failedColumns = {};
  let sql = `SELECT *, ${translatedColumns.map(fieldSelectPart).join(', ')} FROM "${tableName}"`;
  let result;
  try {
    result = await runDuckDBQuery(db, sql);
  } catch {
    const parts = [];
    for (const col of translatedColumns) {
      try {
        await runDuckDBQuery(db, `SELECT ${fieldSelectPart(col)} FROM "${tableName}" LIMIT 1`);
        parts.push(fieldSelectPart(col));
      } catch (err) {
        failedColumns[col.name] = err.message || String(err);
        parts.push(`NULL AS "${col.name}"`);
      }
    }
    sql = `SELECT *, ${parts.join(', ')} FROM "${tableName}"`;
    result = await runDuckDBQuery(db, sql);
  }
  const { columns, rows } = arrowToRows(result);
  return {
    columns,
    rows,
    row_count: rows.length,
    computedColumnNames: translatedColumns.map(c => c.name),
    failedColumns,
  };
};
