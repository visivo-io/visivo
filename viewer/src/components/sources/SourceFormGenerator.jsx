import React, { useState } from 'react';
import SecretPicker, { toSecretRef, secretRefName } from './SecretPicker';
import FilePicker from '../common/FilePicker';

// Eye icon for showing password
const EyeIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 20 20"
    fill="currentColor"
    className="w-5 h-5"
  >
    <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
    <path
      fillRule="evenodd"
      d="M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
      clipRule="evenodd"
    />
  </svg>
);

// Eye-slash icon for hiding password
const EyeSlashIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 20 20"
    fill="currentColor"
    className="w-5 h-5"
  >
    <path
      fillRule="evenodd"
      d="M3.28 2.22a.75.75 0 00-1.06 1.06l14.5 14.5a.75.75 0 101.06-1.06l-1.745-1.745a10.029 10.029 0 003.3-4.38 1.651 1.651 0 000-1.185A10.004 10.004 0 009.999 3a9.956 9.956 0 00-4.744 1.194L3.28 2.22zM7.752 6.69l1.092 1.092a2.5 2.5 0 013.374 3.373l1.091 1.092a4 4 0 00-5.557-5.557z"
      clipRule="evenodd"
    />
    <path d="M10.748 13.93l2.523 2.523a9.987 9.987 0 01-3.27.547c-4.258 0-7.894-2.66-9.337-6.41a1.651 1.651 0 010-1.186A10.007 10.007 0 012.839 6.02L6.07 9.252a4 4 0 004.678 4.678z" />
  </svg>
);

// Last extension only: 'gz' and 'zst' find compressed CSV and JSON files.
// Keep in step with FILE_FORMATS in visivo/models/sources/file_formats.py.
export const DATA_FILE_EXTENSIONS = [
  ...['csv', 'tsv', 'tab', 'txt', 'xlsx', 'parquet', 'pq', 'json', 'jsonl', 'ndjson'],
  ...['avro', 'vortex', 'geojson', 'geojsonl', 'topojson', 'gpkg', 'kml', 'fgb', 'gml', 'gpx'],
  ...['shp', 'gz', 'zst'],
];

// Schema definitions for each source type
// Based on backend Pydantic models in visivo/models/sources/
const SOURCE_SCHEMAS = {
  postgresql: {
    fields: [
      { name: 'host', label: 'Host', type: 'text', required: true, placeholder: 'localhost' },
      { name: 'port', label: 'Port', type: 'port', default: 5432 },
      { name: 'database', label: 'Database', type: 'text', required: true },
      { name: 'username', label: 'Username', type: 'text', required: true },
      { name: 'password', label: 'Password', type: 'secret' },
      { name: 'db_schema', label: 'Schema', type: 'text', placeholder: 'public' },
      { name: 'connection_pool_size', label: 'Connection Pool Size', type: 'number', default: 1 },
    ],
  },
  mysql: {
    fields: [
      { name: 'host', label: 'Host', type: 'text', required: true, placeholder: 'localhost' },
      { name: 'port', label: 'Port', type: 'port', default: 3306 },
      { name: 'database', label: 'Database', type: 'text', required: true },
      { name: 'username', label: 'Username', type: 'text', required: true },
      { name: 'password', label: 'Password', type: 'secret' },
      { name: 'db_schema', label: 'Schema', type: 'text' },
    ],
  },
  snowflake: {
    fields: [
      {
        name: 'account',
        label: 'Account',
        type: 'text',
        required: true,
        placeholder: 'account.region',
      },
      { name: 'database', label: 'Database', type: 'text', required: true },
      { name: 'username', label: 'Username', type: 'text', required: true },
      { name: 'password', label: 'Password', type: 'secret' },
      { name: 'warehouse', label: 'Warehouse', type: 'text' },
      { name: 'db_schema', label: 'Schema', type: 'text' },
      { name: 'role', label: 'Role', type: 'text' },
    ],
  },
  bigquery: {
    fields: [
      { name: 'project', label: 'Project ID', type: 'text', required: true },
      { name: 'database', label: 'Dataset', type: 'text', required: true },
      {
        name: 'credentials_base64',
        label: 'Service Account Key (base64)',
        type: 'secret',
      },
    ],
  },
  duckdb: {
    fields: [
      {
        name: 'database',
        label: 'Database Path',
        type: 'file',
        extensions: ['duckdb', 'db'],
        required: true,
        placeholder: ':memory: or path/to/db.duckdb',
      },
    ],
  },
  sqlite: {
    fields: [
      {
        name: 'database',
        label: 'Database Path',
        type: 'file',
        extensions: ['sqlite', 'sqlite3', 'db'],
        required: true,
        placeholder: 'path/to/database.db',
      },
    ],
  },
  file: {
    fields: [
      {
        name: 'file',
        label: 'File',
        type: 'file',
        extensions: DATA_FILE_EXTENSIONS,
        required: true,
        placeholder: 'path/to/data.parquet',
      },
    ],
  },
  csv: {
    fields: [
      {
        name: 'file',
        label: 'CSV File',
        type: 'file',
        extensions: ['csv', 'tsv'],
        required: true,
        placeholder: 'path/to/data.csv',
      },
    ],
  },
  clickhouse: {
    fields: [
      { name: 'host', label: 'Host', type: 'text', required: true, placeholder: 'localhost' },
      { name: 'port', label: 'Port', type: 'port', default: 9000 },
      { name: 'database', label: 'Database', type: 'text', required: true },
      { name: 'username', label: 'Username', type: 'text', required: true },
      { name: 'password', label: 'Password', type: 'secret' },
      { name: 'connection_pool_size', label: 'Connection Pool Size', type: 'number', default: 1 },
    ],
  },
  redshift: {
    fields: [
      { name: 'host', label: 'Host', type: 'text', required: true },
      { name: 'port', label: 'Port', type: 'port', default: 5439 },
      { name: 'database', label: 'Database', type: 'text', required: true },
      { name: 'username', label: 'Username', type: 'text', required: true },
      { name: 'password', label: 'Password', type: 'secret' },
      { name: 'db_schema', label: 'Schema', type: 'text' },
      { name: 'connection_pool_size', label: 'Connection Pool Size', type: 'number', default: 1 },
    ],
  },
  xls: {
    fields: [
      {
        name: 'file',
        label: 'Excel File',
        type: 'file',
        extensions: ['xlsx'],
        required: true,
        placeholder: 'path/to/data.xlsx',
      },
    ],
  },
};

// A port is a number or an ${env.NAME} reference, so it is a text box that
// stores digits as a number and keeps anything else as typed.
export const parsePortInput = text => (/^\d+$/.test(text) ? Number(text) : text);

// Get schema for a source type (returns empty fields if type not found)
export { toSecretRef, secretRefName };

// A DuckDB `database` can be a DuckLake object, which a text box cannot edit.
export const isStructuredValue = value => value !== null && typeof value === 'object';

export const getSourceSchema = type => {
  return SOURCE_SCHEMAS[type] || { fields: [] };
};

const ENV_VAR_DOCS_URL = 'https://docs.visivo.io/topics/environment-variables/';
const toEnvName = name => name.toUpperCase().replace(/^CREDENTIALS_BASE64$/, 'SERVICE_ACCOUNT_KEY');
const envRefExample = name => `\${env.${toEnvName(name)}}`;

/** What happens to a typed cloud secret: it becomes an account secret (VIS-1758). */
const CloudSecretHint = ({ value, stored }) => {
  const reference = secretRefName(typeof value === 'string' ? value : '');
  if (reference && stored && secretRefName(stored.reference) === reference) {
    return (
      <>
        Stored as the account secret <code className="font-mono">{reference}</code>. The project
        keeps only the reference.
      </>
    );
  }
  if (reference) {
    return (
      <>
        Read from the account secret <code className="font-mono">{reference}</code>.
      </>
    );
  }
  return (
    <>Stored as an account secret when you test or save. Only a reference goes in the project.</>
  );
};

/** What happens to a local secret field's value, in the words of what the server really does. */
const SecretHint = ({ field, value, stored }) => {
  const reference = secretRefName(typeof value === 'string' ? value : '');
  if (reference && stored && secretRefName(stored.reference) === reference) {
    return (
      <>
        Saved in this project&apos;s .env file as <code className="font-mono">{reference}</code>.
        The project file keeps only the reference.
      </>
    );
  }
  if (reference) {
    return (
      <>
        Read from the <code className="font-mono">{reference}</code> environment variable.
      </>
    );
  }
  return (
    <>
      Saved to this project&apos;s .env file when you test or save. Only a reference goes in the
      project file. To use a variable you already have, enter{' '}
      <code className="font-mono">{envRefExample(field.name)}</code>.
    </>
  );
};

const SourceFormGenerator = ({
  sourceType,
  values,
  onChange,
  errors = {},
  // Both come from the server's project capabilities, so the form never asks
  // "am I in cloud?". Under `visivo serve` secretsRequired is false and a
  // secret field stays a masked text box — the password never leaves the
  // author's machine. In cloud it is true: the value must be a ${env.NAME}
  // reference (core rejects a literal on write), so the field becomes a picker
  // over the account's secret names.
  secretsRequired = false,
  secretKeys = [],
  // Where the account manages its secrets, and how to re-read the list. Both
  // come from the server for the same reason the keys do: the viewer has no
  // idea which account it is serving.
  secretsUrl,
  onRefreshSecrets,
  // The secrets stored on the last Test or Save: [{field, reference}].
  storedCredentials = [],
  // Cloud only: whether this user may add an account secret. Then a secret
  // field takes a typed value, stored as a secret on Test or Save, and the
  // picker is one click away. Without it the field is the picker.
  canTypeSecrets = false,
}) => {
  const schema = getSourceSchema(sourceType);
  // Track visibility state for masked fields
  const [visibleFields, setVisibleFields] = useState({});

  // Per field, what the user chose: 'pick' or 'type'. Unset means the default.
  const [secretMode, setSecretMode] = useState({});
  const listed = value =>
    secretKeys.includes(secretRefName(typeof value === 'string' ? value : ''));
  const isSecretPicker = field => {
    if (field.type !== 'secret' || !secretsRequired) return false;
    if (!canTypeSecrets) return true;
    const chosen = secretMode[field.name];
    return chosen ? chosen === 'pick' : listed(values[field.name]);
  };
  // Locally a secret field is still a masked text box — a real password here
  // never leaves the machine. In cloud it is one too when the value is typed.
  const isMasked = field =>
    (field.type === 'secret' && !isSecretPicker(field)) || field.type === 'password';
  const switchSecretMode = (field, mode) => {
    setSecretMode(prev => ({ ...prev, [field.name]: mode }));
    handleFieldChange(field.name, '');
  };

  const handleFieldChange = (fieldName, value) => {
    onChange({
      ...values,
      [fieldName]: value,
    });
  };

  const toggleFieldVisibility = fieldName => {
    setVisibleFields(prev => ({
      ...prev,
      [fieldName]: !prev[fieldName],
    }));
  };

  // Determine the input type for a field
  const getInputType = field => {
    if (field.type === 'number') return 'number';
    if (field.type === 'secret' || field.type === 'password') {
      return visibleFields[field.name] ? 'text' : 'password';
    }
    return 'text';
  };

  if (!sourceType) {
    return (
      <div className="text-gray-500 text-sm italic py-4">
        Select a source type to configure connection settings
      </div>
    );
  }

  if (schema.fields.length === 0) {
    return (
      <div className="text-amber-600 text-sm py-4">
        Configuration schema not available for source type: {sourceType}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {schema.fields.map(field =>
        isStructuredValue(values[field.name]) ? (
          <div key={field.name} data-testid={`${field.name}-structured`}>
            <p className="text-sm font-medium text-gray-700">{field.label}</p>
            <pre className="mt-1 px-3 py-2.5 text-xs text-gray-900 bg-gray-50 rounded-md border border-gray-300 whitespace-pre-wrap break-words">
              {JSON.stringify(values[field.name], null, 2)}
            </pre>
            <p className="mt-1 text-xs text-gray-500">
              This value is an object, for example a DuckLake. Edit it in the project file.
            </p>
            {errors[field.name] && (
              <p className="mt-1 text-xs text-red-500">{errors[field.name]}</p>
            )}
          </div>
        ) : isSecretPicker(field) ? (
          <div key={field.name}>
            <SecretPicker
              field={field}
              value={values[field.name] ?? ''}
              onChange={handleFieldChange}
              secretKeys={secretKeys}
              error={errors[field.name]}
              secretsUrl={secretsUrl}
              onRefreshSecrets={onRefreshSecrets}
            />
            {canTypeSecrets && (
              <button
                type="button"
                onClick={() => switchSecretMode(field, 'type')}
                className="mt-1 text-xs font-medium text-primary-600 hover:underline"
                data-testid={`${field.name}-type-secret`}
              >
                Type a new value instead
              </button>
            )}
          </div>
        ) : (
          <div key={field.name}>
            <div className="relative">
              <input
                type={getInputType(field)}
                id={field.name}
                name={field.name}
                value={values[field.name] ?? field.default ?? ''}
                onChange={e => {
                  const val =
                    field.type === 'number'
                      ? e.target.value
                        ? Number(e.target.value)
                        : ''
                      : field.type === 'port'
                        ? parsePortInput(e.target.value)
                        : e.target.value;
                  handleFieldChange(field.name, val);
                }}
                placeholder={field.placeholder || ''}
                className={`
              block w-full px-3 py-2.5 text-sm text-gray-900
              bg-white rounded-md border appearance-none
              focus:outline-none focus:ring-2 focus:border-primary-500
              peer placeholder-transparent
              ${isMasked(field) ? 'pr-10' : ''}
              ${field.type === 'file' ? 'pr-20' : ''}
              ${
                errors[field.name]
                  ? 'border-red-500 focus:ring-red-500'
                  : 'border-gray-300 focus:ring-primary-500'
              }
            `}
              />
              {field.type === 'file' && (
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
                  <FilePicker
                    extensions={field.extensions}
                    label={field.label}
                    onSelect={path => handleFieldChange(field.name, path)}
                    testId={`${field.name}-file-picker`}
                  />
                </div>
              )}
              {isMasked(field) && (
                <button
                  type="button"
                  onClick={() => toggleFieldVisibility(field.name)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none"
                  title={visibleFields[field.name] ? 'Hide' : 'Show'}
                >
                  {visibleFields[field.name] ? <EyeSlashIcon /> : <EyeIcon />}
                </button>
              )}
              <label
                htmlFor={field.name}
                className={`
              absolute text-sm duration-200 transform -translate-y-4 scale-75 top-2 z-10 origin-[0]
              bg-white px-1 left-2
              peer-placeholder-shown:scale-100 peer-placeholder-shown:-translate-y-1/2
              peer-placeholder-shown:top-1/2
              peer-focus:top-2 peer-focus:scale-75 peer-focus:-translate-y-4
              ${errors[field.name] ? 'text-red-500' : 'text-gray-500 peer-focus:text-primary-500'}
            `}
              >
                {field.label}
                {field.required && <span className="text-red-500 ml-0.5">*</span>}
              </label>
            </div>
            {field.type === 'port' && !errors[field.name] && (
              <p className="mt-1 text-xs text-gray-500">
                A number or an {toSecretRef('NAME')} reference.
              </p>
            )}
            {errors[field.name] && (
              <p className="mt-1 text-xs text-red-500">{errors[field.name]}</p>
            )}
            {field.type === 'secret' && secretsRequired && (
              <p className="mt-1 text-xs text-gray-500" data-testid={`${field.name}-env-hint`}>
                <CloudSecretHint
                  value={values[field.name]}
                  stored={storedCredentials.find(c => c.field === field.name)}
                />
                {secretKeys.length > 0 && (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={() => switchSecretMode(field, 'pick')}
                      className="font-medium text-primary-600 hover:underline"
                      data-testid={`${field.name}-pick-secret`}
                    >
                      Choose an existing secret
                    </button>
                  </>
                )}
              </p>
            )}
            {field.type === 'secret' && !secretsRequired && (
              <p className="mt-1 text-xs text-gray-500" data-testid={`${field.name}-env-hint`}>
                <SecretHint
                  field={field}
                  value={values[field.name]}
                  stored={storedCredentials.find(c => c.field === field.name)}
                />{' '}
                <a
                  href={ENV_VAR_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-500 hover:underline"
                >
                  Learn more
                </a>
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
};

export default SourceFormGenerator;
