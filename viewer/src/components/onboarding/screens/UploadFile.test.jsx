import { acceptFor, sourceConfigFor, sourceNameFor } from './UploadFile';

describe('sourceNameFor', () => {
  test.each([
    ['Sales_Q3.csv', 'sales_q3'],
    ['sales-2.csv', 'sales_2'],
    ['2024 orders.tsv', 'file_2024_orders'],
    ['__.csv', 'file'],
    ['sales.csv.gz', 'sales'],
    ['events.ndjson.zst', 'events'],
    ['no_extension', 'no_extension'],
  ])('%s becomes %s', (filename, expected) => {
    expect(sourceNameFor(filename)).toBe(expected);
  });

  test('a taken name gets the next free number', () => {
    expect(sourceNameFor('sales.csv', ['sales', 'sales_2'])).toBe('sales_3');
  });
});

describe('sourceConfigFor', () => {
  const formats = [
    { format: 'csv', extensions: ['.csv', '.tsv'], source_type: 'file' },
    { format: 'xlsx', extensions: ['.xlsx'], source_type: 'file' },
    { format: 'parquet', extensions: ['.parquet'], source_type: 'file' },
    { format: 'json', extensions: ['.json'], source_type: 'file' },
    { format: 'duckdb', extensions: ['.duckdb'], source_type: 'duckdb' },
    { format: 'sqlite', extensions: ['.sqlite', '.sqlite3'], source_type: 'sqlite' },
  ];

  test('a CSV file becomes a file source on its path, with tidy column names', () => {
    expect(sourceConfigFor({ path: 'files/sales.csv', format: 'csv' }, formats, 'sales')).toEqual({
      name: 'sales',
      type: 'file',
      file: 'files/sales.csv',
      normalize_names: true,
    });
  });

  test.each(['parquet', 'json'])('a %s file keeps its own column names', format => {
    expect(sourceConfigFor({ path: `files/a.${format}`, format }, formats, 'a')).toEqual({
      name: 'a',
      type: 'file',
      file: `files/a.${format}`,
    });
  });

  test('an Excel file becomes a file source on its path, with tidy column names', () => {
    expect(sourceConfigFor({ path: 'files/plan.xlsx', format: 'xlsx' }, formats, 'plan')).toEqual({
      name: 'plan',
      type: 'file',
      file: 'files/plan.xlsx',
      normalize_names: true,
    });
  });

  test.each([
    ['files/shop.duckdb', 'duckdb'],
    ['files/shop.sqlite', 'sqlite'],
  ])('a database file %s becomes a %s source on its database path', (path, format) => {
    expect(sourceConfigFor({ path, format }, formats, 'shop')).toEqual({
      name: 'shop',
      type: format,
      database: path,
    });
  });
});

test('the file dialog also accepts the last part of a compound extension', () => {
  expect(acceptFor(['.csv', '.csv.gz', '.json.gz'])).toBe('.csv,.csv.gz,.gz,.json.gz');
});
