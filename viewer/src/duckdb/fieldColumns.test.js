/* global BigInt */
import { computeFieldColumns, fieldSelectPart, translateFieldColumns } from './fieldColumns';
import { DateDay, TimestampMicrosecond } from 'apache-arrow';
import { runDuckDBQuery } from './queries';

jest.mock('./queries', () => ({ runDuckDBQuery: jest.fn() }));
jest.mock('./duckdb', () => ({ getConnection: jest.fn() }));
jest.mock('../api/expressions', () => ({ translateExpressions: jest.fn() }));

const arrow = (columns, rows, types = {}) => ({
  schema: { fields: columns.map(name => ({ name, type: types[name] })) },
  numRows: rows.length,
  getChildAt: i => ({ get: r => rows[r][columns[i]] }),
});

describe('fieldSelectPart', () => {
  it('evaluates a dimension per row and a metric over the whole result', () => {
    expect(fieldSelectPart({ name: 'd', type: 'dimension', duckdbExpression: 'upper(x)' })).toBe(
      'upper(x) AS "d"'
    );
    expect(fieldSelectPart({ name: 'm', type: 'metric', duckdbExpression: 'sum(x)' })).toBe(
      'sum(x) OVER () AS "m"'
    );
  });
});

describe('translateFieldColumns', () => {
  it('keeps DuckDB expressions as they are', async () => {
    const translate = jest.fn();
    const out = await translateFieldColumns([{ name: 'd', expression: 'x' }], translate);
    expect(translate).not.toHaveBeenCalled();
    expect(out[0].duckdbExpression).toBe('x');
  });

  it('translates expressions written in the source dialect', async () => {
    const translate = jest.fn().mockResolvedValue({
      translations: [{ name: 'd', duckdb_expression: 'strftime(x)' }],
    });
    const out = await translateFieldColumns(
      [{ name: 'd', expression: 'to_char(x)', type: 'dimension', sourceDialect: 'postgres' }],
      translate
    );
    expect(translate).toHaveBeenCalledWith(
      [{ name: 'd', expression: 'to_char(x)', type: 'dimension' }],
      'postgres'
    );
    expect(out[0].duckdbExpression).toBe('strftime(x)');
  });
});

describe('computeFieldColumns', () => {
  beforeEach(() => runDuckDBQuery.mockReset());

  it('adds every field as a column', async () => {
    runDuckDBQuery.mockResolvedValue(arrow(['x', 'm'], [{ x: 1, m: BigInt(3) }]));
    const out = await computeFieldColumns({}, 't', [
      { name: 'm', type: 'metric', duckdbExpression: 'sum(x)' },
    ]);
    expect(runDuckDBQuery).toHaveBeenCalledWith({}, 'SELECT *, sum(x) OVER () AS "m" FROM "t"');
    expect(out.rows).toEqual([{ x: 1, m: 3 }]);
    expect(out.computedColumnNames).toEqual(['m']);
    expect(out.failedColumns).toEqual({});
  });

  it('returns a failing field as NULL and names its error', async () => {
    runDuckDBQuery
      .mockRejectedValueOnce(new Error('bad'))
      .mockRejectedValueOnce(new Error('no column y'))
      .mockResolvedValueOnce(arrow(['ok'], [{ ok: 1 }]))
      .mockResolvedValueOnce(arrow(['x', 'bad', 'ok'], [{ x: 1, bad: null, ok: 1 }]));
    const out = await computeFieldColumns({}, 't', [
      { name: 'bad', type: 'dimension', duckdbExpression: 'y' },
      { name: 'ok', type: 'dimension', duckdbExpression: 'x' },
    ]);
    expect(out.failedColumns).toEqual({ bad: 'no column y' });
    expect(runDuckDBQuery).toHaveBeenLastCalledWith(
      {},
      'SELECT *, NULL AS "bad", x AS "ok" FROM "t"'
    );
  });

  it('returns dates and timestamps as ISO strings, not epoch milliseconds', async () => {
    runDuckDBQuery.mockResolvedValue(
      arrow(
        ['day', 'at', 'n'],
        [
          { day: 1792627200000, at: 1792670400000, n: 1 },
          { day: null, at: null, n: 2 },
        ],
        { day: new DateDay(), at: new TimestampMicrosecond() }
      )
    );
    const out = await computeFieldColumns({}, 't', [
      { name: 'n', type: 'dimension', duckdbExpression: 'n' },
    ]);
    expect(out.rows).toEqual([
      { day: '2026-10-22', at: '2026-10-22T12:00:00.000Z', n: 1 },
      { day: null, at: null, n: 2 },
    ]);
  });
});
