import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CircularProgress from '@mui/material/CircularProgress';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { PiPencilSimple } from 'react-icons/pi';
import useStore from '../../../stores/store';
import { useModelQueryJob } from '../../../hooks/useModelQueryJob';
import { resolveModelSourceName } from '../../../utils/resolveModelSourceName';
import FieldPill from '../common/FieldPill';
import DraggableTh from '../common/DraggableTh';
import DataTable from '../../common/DataTable';
import DataTableHeader from '../../common/DataTableHeader';
import ColumnProfilePanel from '../../explorer/ColumnProfilePanel';
import AddComputedColumnPopover from '../../explorer/AddComputedColumnPopover';
import { inferColumnTypes } from '../../../utils/inferColumnTypes';
import { computeColumnProfile } from '../../../utils/computeColumnProfile';
import { getSourceDialect } from '../../../stores/explorerStore';

const ModelPreviewColumnHeader = ({ column, sorting, onSortChange, onInfoClick }) => (
  <DraggableTh
    as="div"
    name={column.name}
    sourceType="model-preview"
    dataTestId={`model-preview-col-${column.name}`}
  >
    <DataTableHeader
      column={column}
      sorting={sorting}
      onSortChange={onSortChange}
      onInfoClick={onInfoClick}
    />
  </DraggableTh>
);

/**
 * SemanticFieldsStrip — the model's dimension + metric pills (VIS-1009 secondary).
 *
 * A compact strip of the model's semantic-layer fields, rendered with the shared
 * `FieldPill` (colored + iconed via objectTypeConfigs — dimension=teal,
 * metric=cyan). Renders nothing when the model owns no fields, so it never adds
 * chrome to a plain SQL model.
 */

const ModelFieldsToolbar = ({ modelName, summary, onAddField, onValidate }) => {
  const dimensions = useStore(s => s.dimensions);
  const metrics = useStore(s => s.metrics);
  const fetchDimensions = useStore(s => s.fetchDimensions);
  const fetchMetrics = useStore(s => s.fetchMetrics);

  // Fetch AT MOST ONCE per mount (ref-guarded, NOT length-guarded): every
  // fetch action writes a FRESH array even when the backend returns nothing,
  // so an empty-collection guard keyed on array identity refires forever
  // (fetch → new [] → effect → fetch …).
  const didFetchRef = useRef(false);
  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    if ((!dimensions || dimensions.length === 0) && typeof fetchDimensions === 'function') {
      fetchDimensions();
    }
    if ((!metrics || metrics.length === 0) && typeof fetchMetrics === 'function') fetchMetrics();
  }, [dimensions, fetchDimensions, metrics, fetchMetrics]);

  const ownedDimensions = useMemo(
    () =>
      Array.isArray(dimensions)
        ? dimensions.filter(d => (d.parentModel || d.config?.model) === modelName)
        : [],
    [dimensions, modelName]
  );
  const ownedMetrics = useMemo(
    () =>
      Array.isArray(metrics)
        ? metrics.filter(m => (m.parentModel || m.config?.model) === modelName)
        : [],
    [metrics, modelName]
  );

  const existingNames = useMemo(
    () => new Set([...ownedDimensions, ...ownedMetrics].map(f => f.name)),
    [ownedDimensions, ownedMetrics]
  );

  return (
    <div
      data-testid="model-semantic-fields"
      className="flex flex-wrap items-center gap-1.5 border-b border-gray-200 bg-secondary-50 px-4 py-2"
    >
      {summary}
      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
        Metrics / Dimensions
      </span>
      {ownedDimensions.map(d => (
        <FieldPill
          key={`dim-${d.name}`}
          type="dimension"
          name={d.name}
          data-testid={`model-field-pill-dimension-${d.name}`}
        />
      ))}
      {ownedMetrics.map(m => (
        <FieldPill
          key={`met-${m.name}`}
          type="metric"
          name={m.name}
          data-testid={`model-field-pill-metric-${m.name}`}
        />
      ))}
      {ownedDimensions.length === 0 && ownedMetrics.length === 0 && (
        <span className="text-[11px] text-gray-400">None yet</span>
      )}
      <div className="ml-auto">
        <AddComputedColumnPopover
          onAdd={onAddField}
          onValidate={onValidate}
          existingNames={existingNames}
          placement="below"
        />
      </div>
    </div>
  );
};

/**
 * ModelPreview — VIS-801 / N-6; de-duplicated at 6c-T2 (shell-ia #9, "model
 * tab shows the same SQL in two editors at once").
 *
 * Renders the active model's source/fields chrome, a Run button, and a
 * result-table preview — the result table renders only AFTER the user clicks
 * Run, executing the model's SQL against its source via the EXISTING
 * `useModelQueryJob` hook (the same /api/model-query-jobs path the Explorer
 * SQL editor uses). This pane used to ALSO render a second, read-only Monaco
 * copy of the exact SQL the right rail's `ModelEditForm` already edits — two
 * editors, one of them locked, with nothing to tell a first-time user which
 * was real. The rail IS the editor; this pane is its results/lineage
 * complement, not a twin — see `RightRailEditPanel`'s `model` branch for the
 * one editable SQL surface.
 *
 * The model record is resolved from the model store by name (RightRailEditPanel
 * COLLECTION_KEY['model'] = 'models'). The source name is read from the model's
 * `source` ref (falling back to the first available source / project default).
 */
const ModelPreview = ({ activeObject, record: providedRecord }) => {
  const name = activeObject?.name || null;
  const models = useStore(s => s.models);
  const fetchModels = useStore(s => s.fetchModels);
  const sources = useStore(s => s.sources);
  const fetchSources = useStore(s => s.fetchSources);
  const defaults = useStore(s => s.defaults);
  const fetchDefaults = useStore(s => s.fetchDefaults);
  // The live SQL from the rail editor, if this model is the one being edited
  // (VIS-1221) — so Run executes what's on screen, not the last-saved config.
  const modelSqlDraft = useStore(s => s.workspaceModelSqlDraft);

  const { status, progress, progressMessage, result, error, isRunning, executeQuery } =
    useModelQueryJob();

  // Same ref-guarded fetch-once as SemanticFieldsStrip: the effect is keyed on
  // collection identity, and an empty backend response still produces a fresh
  // [] — gating on length alone loops forever.
  const didFetchRef = useRef(false);
  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    if ((!models || models.length === 0) && typeof fetchModels === 'function') fetchModels();
    if ((!sources || sources.length === 0) && typeof fetchSources === 'function') fetchSources();
    if (!defaults && typeof fetchDefaults === 'function') fetchDefaults();
  }, [
    models,
    fetchModels,
    sources,
    fetchSources,
    defaults,
    fetchDefaults,
  ]);

  const record = useMemo(() => {
    const find = arr => (Array.isArray(arr) ? arr.find(m => m.name === name) || null : null);
    return find(models) || null;
  }, [models, name]);

  // The frame resolves the record (via useCanvasRecord) and passes the unwrapped
  // config as `record`. Falls back to the local `models` lookup when mounted
  // standalone.
  const config = useMemo(
    () => providedRecord || (record ? record.config || record : null),
    [providedRecord, record]
  );
  // Prefer the rail editor's live SQL when it's editing THIS model, so a single
  // Run executes the on-screen query with no save-then-run round trip (VIS-1221).
  const modelName = config?.name || name;
  const draftSql =
    modelSqlDraft && modelSqlDraft.name === modelName ? modelSqlDraft.sql : null;
  const sql = draftSql != null ? draftSql : config?.sql || '';

  const sourceName = useMemo(
    () => resolveModelSourceName(config?.source, sources, defaults),
    [config, sources, defaults]
  );

  const [hasRun, setHasRun] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(1000);
  const [profileColumn, setProfileColumn] = useState(null);
  const validateExpression = useStore(s => s.validateExplorerExpression);
  const queueWorkspaceModelField = useStore(s => s.queueWorkspaceModelField);

  const sourceDialect = useMemo(
    () =>
      getSourceDialect(
        sourceName,
        (Array.isArray(sources) ? sources : []).map(s => ({
          name: s.name,
          type: s.config?.type || s.type,
        }))
      ),
    [sourceName, sources]
  );
  const handleValidateField = useCallback(
    expression => validateExpression?.(expression, sourceDialect),
    [validateExpression, sourceDialect]
  );
  const handleAddField = useCallback(
    field => queueWorkspaceModelField?.(modelName, field),
    [queueWorkspaceModelField, modelName]
  );

  const handleRun = () => {
    if (!sourceName || !sql) return;
    setHasRun(true);
    executeQuery(sourceName, sql).catch(() => {});
  };

  const rows = useMemo(() => result?.rows || result?.data || [], [result]);
  const columns = useMemo(() => {
    if (result?.columns) return result.columns;
    if (Array.isArray(rows) && rows.length > 0) return Object.keys(rows[0]);
    return [];
  }, [result, rows]);
  const tableColumns = useMemo(() => inferColumnTypes(columns, rows), [columns, rows]);
  const totalRowCount = result?.row_count || rows.length;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = useMemo(
    () => rows.slice(page * pageSize, (page + 1) * pageSize),
    [rows, page, pageSize]
  );
  const selectedProfile = useMemo(() => {
    if (!profileColumn || !rows.length) return null;
    const colDef = tableColumns.find(c => c.name === profileColumn);
    return colDef ? computeColumnProfile(profileColumn, colDef, rows) : null;
  }, [profileColumn, rows, tableColumns]);

  useEffect(() => {
    setPage(0);
    setProfileColumn(null);
  }, [result]);

  if (!config) {
    return (
      <div
        data-testid="model-preview-empty"
        className="flex flex-1 items-center justify-center bg-gray-50 p-8 text-center"
      >
        <span className="text-sm text-gray-500">
          {name ? `Model "${name}" not found.` : 'No model selected.'}
        </span>
      </div>
    );
  }

  return (
    <div data-testid="model-preview" className="flex flex-1 min-h-0 min-w-0 flex-col bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2">
        <span className="text-[12px] text-gray-500">
          {sourceName ? (
            <>
              Source: <span className="font-mono text-gray-700">{sourceName}</span>
            </>
          ) : (
            'No source resolved'
          )}
        </span>
        <button
          type="button"
          data-testid="model-preview-run"
          onClick={handleRun}
          disabled={isRunning || !sourceName || !sql}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isRunning ? (
            <CircularProgress size={12} style={{ color: 'white' }} />
          ) : (
            <PlayArrowIcon style={{ fontSize: 16 }} />
          )}
          Run
        </button>
      </div>

      <ModelFieldsToolbar
        modelName={config.name || name}
        onAddField={handleAddField}
        onValidate={handleValidateField}
        summary={
          status === 'completed' && !error && hasRun ? (
            <span className="mr-3 text-[11px] text-gray-500" data-testid="model-preview-summary">
              {totalRowCount.toLocaleString()} row{totalRowCount !== 1 ? 's' : ''}
              {result?.truncated ? ' (truncated)' : ''}
              {result?.execution_time_ms ? ` · ${result.execution_time_ms}ms` : ''}
            </span>
          ) : null
        }
      />

      {/* shell-ia #9: this pane used to duplicate the SQL right rail's
          `ModelEditForm` already edits, in a second, read-only Monaco
          instance — two editors, one locked, no signal which was real. One
          editing surface now: this hint points at it instead of re-showing
          the text. */}
      <div
        data-testid="model-preview-edit-hint"
        className="flex items-center gap-1.5 border-b border-gray-200 bg-gray-50 px-4 py-2 text-[12px] text-gray-500"
      >
        <PiPencilSimple aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-400" />
        Edit this model's SQL in the right rail — this pane runs it and shows results.
      </div>

      <div data-testid="model-preview-results" className="flex flex-1 min-h-0 overflow-hidden">
        {!hasRun ? (
          <div className="flex h-full flex-1 items-center justify-center text-center">
            <span className="text-sm text-gray-500">Run the query to preview results.</span>
          </div>
        ) : isRunning ? (
          <div className="flex h-full flex-1 flex-col items-center justify-center gap-3 text-center">
            <CircularProgress size={32} />
            <span className="text-sm text-gray-600">{progressMessage || 'Running query…'}</span>
            <div className="h-1.5 w-48 overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${(progress || 0) * 100}%` }}
              />
            </div>
          </div>
        ) : error ? (
          <div
            data-testid="model-preview-error"
            className="m-3 h-fit flex-1 overflow-auto rounded bg-highlight-50 p-3 font-mono text-sm text-highlight-700"
          >
            {typeof error === 'string' ? error : error?.message || String(error)}
          </div>
        ) : status === 'completed' && columns.length > 0 ? (
          <>
            <div className="flex-1 min-w-0">
              <DataTable
                variant="flush"
                columns={tableColumns}
                rows={pageRows}
                totalRowCount={totalRowCount}
                page={page}
                pageSize={pageSize}
                pageCount={pageCount}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                onColumnProfileRequest={setProfileColumn}
                height="100%"
                HeaderComponent={ModelPreviewColumnHeader}
              />
            </div>
            <ColumnProfilePanel
              column={profileColumn}
              profile={selectedProfile}
              rowCount={totalRowCount}
              onClose={() => setProfileColumn(null)}
              isOpen={!!profileColumn && !!selectedProfile}
            />
          </>
        ) : (
          <div className="flex h-full flex-1 items-center justify-center text-center">
            <span className="text-sm text-gray-500">Query returned no rows.</span>
          </div>
        )}
      </div>
    </div>
  );
};

export default ModelPreview;
