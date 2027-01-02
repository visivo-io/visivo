import React from 'react';
import Select from '../common/Select';

// Available source types — must stay in sync with visivo's SourceField union
// (visivo/models/sources/fields.py) AND the field schemas in
// SourceFormGenerator's SOURCE_SCHEMAS. Every entry here needs a schema there,
// or the form shows "Configuration schema not available". (trino/databricks are
// NOT visivo source types; redshift/clickhouse are, and have schemas.)
export const SOURCE_TYPES = [
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL' },
  { value: 'redshift', label: 'Redshift' },
  { value: 'snowflake', label: 'Snowflake' },
  { value: 'bigquery', label: 'BigQuery' },
  { value: 'clickhouse', label: 'ClickHouse' },
  { value: 'duckdb', label: 'DuckDB' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'file', label: 'File' },
];

// Deprecated in favor of 'file'. Shown only for a source that already uses one.
const REPLACED_SOURCE_TYPES = [
  { value: 'csv', label: 'CSV (deprecated)' },
  { value: 'xls', label: 'Excel (deprecated)' },
];

export const sourceTypeOptions = current => [
  ...SOURCE_TYPES,
  ...REPLACED_SOURCE_TYPES.filter(({ value }) => value === current),
];

const SourceTypeSelector = ({ value, onChange, disabled = false }) => {
  return (
    <div className="relative">
      <Select
        data-testid="source-type-select"
        aria-label="Source Type"
        placeholder="Select source type..."
        value={value || ''}
        options={sourceTypeOptions(value)}
        onChange={v => onChange(v || '')}
        disabled={disabled}
        isSearchable
      />
      <label className="absolute text-sm text-gray-500 -top-2 left-2 bg-white px-1 z-10">
        Source Type
      </label>
    </div>
  );
};

export default SourceTypeSelector;
