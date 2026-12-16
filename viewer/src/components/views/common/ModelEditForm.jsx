import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import useTextInsertDrop from '../../../hooks/useTextInsertDrop';
import DropTargetOverlay from './DropTargetOverlay';
import useFormBaseline from '../../../hooks/useFormBaseline';
import SqlMonacoEditor from '../../explorer/SqlMonacoEditor';
import { resolveModelSourceName } from '../../../utils/resolveModelSourceName';
import useStore from '../../../stores/store';
import RefSelector from './RefSelector';
import { FormInput, FormAlert, FormLayout, FormFooter } from '../../styled/FormComponents';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import AddIcon from '@mui/icons-material/Add';
import RepeatableItemCard from './RepeatableItemCard';
import { getTypeByValue } from './objectTypeConfigs';
import FieldExpressionEditor, { FieldTypeBadge } from './FieldExpressionEditor';
import { getSourceDialect } from '../../../stores/explorerStore';
import useRenameFlow from '../../../hooks/useRenameFlow';
import RenameImpactDialog from '../workspace/RenameImpactDialog';

const SQL_DROP_TYPES = ['sourceTable', 'sourceColumn', 'column'];

const toFieldList = (dimensions = [], metrics = []) => [
  ...metrics.map(f => ({ ...f, kind: 'metric' })),
  ...dimensions.map(f => ({ ...f, kind: 'dimension' })),
];

const fieldsOfKind = (fields, kind) =>
  fields.filter(f => f.kind === kind).map(({ kind: _kind, ...field }) => field);

/**
 * ModelEditForm - Form for creating/editing SqlModel
 *
 * Props:
 * - model: Existing model to edit (null for create mode)
 * - onSave: Callback after successful save
 * - onCancel: Callback to cancel editing
 * - onNavigateToEmbedded: Callback(type, object, options) to navigate to an embedded object
 *   options.applyToParent: (parentConfig, embeddedConfig) => newParentConfig
 */
const ModelEditForm = ({ model, onSave, onCancel, onNavigateToEmbedded, onDirtyChange }) => {
  const validateExpression = useStore(state => state.validateExplorerExpression);
  const fieldRequests = useStore(state => state.workspaceModelFieldRequests);
  const takeWorkspaceModelFieldRequests = useStore(
    state => state.takeWorkspaceModelFieldRequests
  );
  const deleteModel = useStore(state => state.deleteModel);
  const checkCommitStatus = useStore(state => state.checkCommitStatus);
  const fetchSources = useStore(state => state.fetchSources);
  const sources = useStore(state => state.sources);
  const defaults = useStore(state => state.defaults);
  const fetchDefaults = useStore(state => state.fetchDefaults);
  const setWorkspaceLiveValues = useStore(state => state.setWorkspaceLiveValues);
  const clearWorkspaceLiveValues = useStore(state => state.clearWorkspaceLiveValues);

  const isCreate = !model;

  // Form state
  const [name, setName] = useState('');
  const rename = useRenameFlow({
    type: 'model',
    recordName: model?.name || '',
    name,
    onCancel: setName,
  });
  const [sql, setSql] = useState('');
  const [source, setSource] = useState(null); // Stored as ref(name) format
  // One list, so a field whose detected type changes keeps its place and focus.
  const [fields, setFields] = useState([]);
  const dimensions = useMemo(() => fieldsOfKind(fields, 'dimension'), [fields]);
  const metrics = useMemo(() => fieldsOfKind(fields, 'metric'), [fields]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Check if source is embedded (object) vs referenced (string)
  const hasEmbeddedSource = model?.config?.source && typeof model.config.source === 'object';

  const completionSourceName = useMemo(
    () => resolveModelSourceName(hasEmbeddedSource ? null : source, sources, defaults),
    [hasEmbeddedSource, source, sources, defaults]
  );

  const sourceDialect = useMemo(
    () =>
      getSourceDialect(
        completionSourceName,
        (sources || []).map(s => ({ name: s.name, type: s.config?.type || s.type }))
      ),
    [completionSourceName, sources]
  );
  const validateField = useCallback(
    expression => validateExpression?.(expression, sourceDialect),
    [validateExpression, sourceDialect]
  );

  const sqlEditorRef = useRef(null);
  const handleSqlEditorMount = useCallback(editor => {
    sqlEditorRef.current = editor;
  }, []);
  const insertIntoSql = useCallback(text => {
    const editor = sqlEditorRef.current;
    if (!editor) return;
    editor.focus();
    editor.trigger('drop', 'type', { text });
  }, []);
  const { setNodeRef: setSqlDropRef, dropState: sqlDropState } = useTextInsertDrop({
    accepts: SQL_DROP_TYPES,
    onInsertText: insertIntoSql,
  });

  const updateField = (index, patch) =>
    setFields(current => current.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  const removeField = index => setFields(current => current.filter((_, i) => i !== index));
  const formRef = useRef(null);
  const revealNewFieldRef = useRef(false);
  useEffect(() => {
    if (!revealNewFieldRef.current || fields.length === 0) return;
    revealNewFieldRef.current = false;
    const card = formRef.current?.querySelector(`[data-testid="field-card-${fields.length - 1}"]`);
    card?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    card?.querySelector('input')?.focus({ preventScroll: true });
  }, [fields.length]);
  const appendBlankFields = count => {
    revealNewFieldRef.current = true;
    setFields(current => [
      ...current,
      ...Array.from({ length: count }, () => ({ kind: 'dimension', name: '', expression: '' })),
    ]);
  };
  const addField = () => appendBlankFields(1);

  // VIS-1133: the saved model, as form state.
  const applyValues = useCallback(values => {
    setName(values.name);
    setSql(values.sql);
    setSource(values.source);
    setFields(toFieldList(values.dimensions, values.metrics));
  }, []);
  // Per-object drafts: unsaved edits survive navigating away and reloads.
  const draftKey = !isCreate && model?.name ? `model:${model.name}` : undefined;
  const { seed, discard, isDirtyAgainst } = useFormBaseline(applyValues, draftKey);

  useEffect(() => {
    if (model) {
      seed({
        name: model.name || '',
        sql: model.config?.sql || '',
        // Source may be a ref() string, an embedded object, or null — only a
        // string reference belongs in form state.
        source: typeof model.config?.source === 'string' ? model.config.source : null,
        dimensions: model.config?.dimensions || [],
        metrics: model.config?.metrics || [],
      });
    } else {
      seed({ name: '', sql: '', source: null, dimensions: [], metrics: [] });
    }
    // Re-seeding on `seed` would wipe the user's in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  // The preview table's "+" asks for a field here, so there is one way to add one.
  useEffect(() => {
    if (isCreate || !model?.name || !fieldRequests?.[model.name]) return;
    const count = takeWorkspaceModelFieldRequests(model.name);
    if (count) appendBlankFields(count);
  }, [isCreate, model?.name, fieldRequests, takeWorkspaceModelFieldRequests]);

  const dirty = isDirtyAgainst({ name, sql, source, dimensions, metrics });

  // The canvas runs and profiles what is in this form, not only the last save.
  const liveName = isCreate ? null : model?.name;
  useEffect(() => {
    if (liveName) setWorkspaceLiveValues('model', liveName, { sql, source, dimensions, metrics });
  }, [liveName, sql, source, dimensions, metrics, setWorkspaceLiveValues]);
  useEffect(() => {
    if (!liveName) return undefined;
    return () => clearWorkspaceLiveValues('model', liveName);
  }, [liveName, clearWorkspaceLiveValues]);

  // Report upward so the tab strip's unsaved dot and its guarded close reflect
  // real edits (VIS-1133) — the rail clears it on unmount.
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Fetch sources on mount to populate RefSelector
  useEffect(() => {
    fetchSources();
  }, [fetchSources]);

  useEffect(() => {
    if (!defaults && typeof fetchDefaults === 'function') fetchDefaults();
  }, [defaults, fetchDefaults]);

  const handleFormSubmit = e => {
    e.preventDefault();
    handleSave();
  };

  const persist = async nameToSave => {
    setError(null);
    setSaving(true);

    // Build config object
    const config = {
      name: nameToSave.trim(),
      sql: sql.trim(),
    };

    // Preserve embedded source if it exists, otherwise use selected ref
    if (hasEmbeddedSource) {
      config.source = model.config.source;
    } else if (source) {
      config.source = source;
    }

    // Include inline dimensions and metrics from state. An entirely blank row
    // is an "Add" the user never filled in — persisting it would write
    // `{name: '', expression: ''}`, which fails validation on the way back.
    // A partially-filled row IS kept, so the error names the real problem.
    const isBlank = field => !field?.name?.trim() && !field?.expression?.trim();
    const filledDimensions = dimensions.filter(d => !isBlank(d));
    const filledMetrics = metrics.filter(m => !isBlank(m));
    if (filledDimensions.length > 0) {
      config.dimensions = filledDimensions;
    }
    if (filledMetrics.length > 0) {
      config.metrics = filledMetrics;
    }

    // Call unified save - parent handles routing and panel close
    const result = await onSave('model', config.name, config);

    setSaving(false);

    if (!result?.success) {
      setError(result?.error || 'Failed to save model');
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!isCreate && rename.nameChanged) {
      await rename.start(() => persist(model.name));
      return;
    }
    await persist(name);
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);

    try {
      const result = await deleteModel(model.name);
      if (result.success) {
        await checkCommitStatus();
        // Optional, and named `onCancel` here where every sibling form calls it
        // `onClose` — the rail supplies both for exactly that reason. Calling it
        // unguarded threw `onCancel is not a function` on every right-rail
        // delete of a model (VIS-1234).
        onCancel?.();
      } else {
        setError(result.error || 'Failed to delete model');
        setShowDeleteConfirm(false);
      }
    } catch (err) {
      setError(err.message || 'Failed to delete model');
      setShowDeleteConfirm(false);
    } finally {
      setDeleting(false);
    }
  };

  const isValid = name.trim() && sql.trim();
  const isNewObject = model?.status === 'new';

  return (
    // `flex h-full flex-col` so FormLayout's `flex-1 overflow-y-auto` gets a
    // height to fill — the other leaf forms return a fragment and inherit that
    // from the rail, but this one owns a <form> element in between.
    <form ref={formRef} onSubmit={handleFormSubmit} className="flex h-full flex-col">
      {rename.dialogProps && <RenameImpactDialog {...rename.dialogProps} />}
      <FormLayout>
        {error && <FormAlert variant="error">{error}</FormAlert>}

        <FormInput
          id="model-name"
          label="Model Name"
          value={name}
          onChange={e => setName(e.target.value)}
          disabled={!isCreate && !rename.supported}
          helperText={
            !isCreate && rename.nameChanged
              ? 'Saving will rename this model and update everything that references it.'
              : undefined
          }
        />

        {/* SQL field - Monaco Editor doesn't fit the standard form pattern */}
        <div className="space-y-1">
          <label htmlFor="model-sql" className="block text-sm font-medium text-gray-700">
            SQL Query
          </label>
          <div
            ref={setSqlDropRef}
            data-testid="model-sql-drop-zone"
            data-drop-state={sqlDropState || undefined}
            className="relative border border-gray-300 rounded-md overflow-hidden"
          >
            <SqlMonacoEditor
              onMount={handleSqlEditorMount}
              height={Math.max(160, (sql.split('\n').length + 1) * 19)}
              value={sql}
              onChange={setSql}
              sourceName={completionSourceName}
              options={{
                padding: { top: 12, bottom: 12, left: 8, right: 8 },
                folding: false,
                lineDecorationsWidth: 12,
              }}
            />
            <DropTargetOverlay
              state={sqlDropState}
              label="Insert at cursor"
              tone="dark"
              testId="model-sql-drop-overlay"
            />
          </div>
          <p className="text-xs text-gray-500">
            Write the SQL query that will generate your model's data.
          </p>
        </div>

        {/* Show embedded source as clickable link, or RefSelector for selection */}
        {hasEmbeddedSource ? (() => {
          const sourceTypeConfig = getTypeByValue('source');
          const SourceIcon = sourceTypeConfig?.icon;
          const embeddedConfig = model.config.source;
          return (
            <div className="space-y-1">
              <label className="block text-sm font-medium text-gray-700">
                Data Source
              </label>
              <button
                type="button"
                onClick={() => {
                  if (onNavigateToEmbedded) {
                    // Create synthetic source with embedded marker
                    const syntheticSource = {
                      name: `(embedded in ${model.name})`,
                      config: embeddedConfig,
                      _embedded: { parentType: 'model', parentName: model.name, path: 'source' },
                    };
                    // Navigate with applyToParent to update model's source on save
                    onNavigateToEmbedded('source', syntheticSource, {
                      applyToParent: (parentConfig, newSourceConfig) => ({
                        ...parentConfig,
                        source: newSourceConfig,
                      }),
                    });
                  }
                }}
                className={`w-full flex items-center gap-2 px-3 py-2 rounded-md border transition-colors ${sourceTypeConfig?.colors?.node || 'bg-gray-50 border-gray-200'} ${sourceTypeConfig?.colors?.bgHover || 'hover:bg-gray-100'}`}
              >
                {SourceIcon && <SourceIcon fontSize="small" className={sourceTypeConfig?.colors?.text || 'text-gray-600'} />}
                <span className={`text-sm font-medium ${sourceTypeConfig?.colors?.text || 'text-gray-700'}`}>
                  Source: {embeddedConfig.type || 'embedded'}
                </span>
                <ChevronRightIcon fontSize="small" className={`ml-auto ${sourceTypeConfig?.colors?.text || 'text-gray-600'}`} />
              </button>
              {typeof embeddedConfig.database === 'string' && embeddedConfig.database && (
                <p className="text-xs text-gray-500 ml-1">
                  Database: {embeddedConfig.database}
                </p>
              )}
            </div>
          );
        })() : (
          <RefSelector
            value={source}
            onChange={setSource}
            objectType="source"
            label="Data Source"
            placeholder="No source (use default)"
            helperText="Select a source to run the SQL query against, or leave empty to use the default source."
          />
        )}

        {!isCreate && (
          <div className="space-y-2" data-testid="model-fields">
            <div className="flex items-center justify-between">
              <label className="block text-sm font-medium text-gray-700">
                Metrics / Dimensions
              </label>
              <button
                type="button"
                onClick={addField}
                className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 rounded transition-colors"
              >
                <AddIcon fontSize="small" />
                Add field
              </button>
            </div>
            {fields.length === 0 ? (
              <p className="text-xs text-gray-500 italic">
                No fields yet. Add an expression; an aggregate becomes a metric, anything else a
                dimension.
              </p>
            ) : (
              fields.map((field, index) => (
                <RepeatableItemCard
                  key={index}
                  title={field.name || `Field ${index + 1}`}
                  headerExtra={<FieldTypeBadge type={field.kind} />}
                  onRemove={() => removeField(index)}
                  removeTitle="Remove field"
                  data-testid={`field-card-${index}`}
                >
                  <FieldExpressionEditor
                    variant="panel"
                    acceptDrops
                    name={field.name || ''}
                    expression={field.expression || ''}
                    onNameChange={next => updateField(index, { name: next })}
                    onExpressionChange={next => updateField(index, { expression: next })}
                    onValidate={validateField}
                    onTypeDetected={kind => updateField(index, { kind })}
                  />
                  <FormInput
                    id={`field-description-${index}`}
                    label="Description (optional)"
                    value={field.description || ''}
                    onChange={e => updateField(index, { description: e.target.value })}
                    data-testid="field-description"
                  />
                </RepeatableItemCard>
              ))
            )}
          </div>
        )}

      </FormLayout>

      {/* The shared footer, like every other leaf form — it owns the delete
          affordance, its confirmation, and the Discard/Save pair, so this form
          stops re-implementing all three with its own spacing and colours. */}
      <FormFooter
        onCancel={isCreate ? onCancel : discard}
        cancelLabel={isCreate ? 'Cancel' : 'Discard'}
        cancelDisabled={saving || deleting || (!isCreate && !dirty)}
        onSave={handleSave}
        saving={saving}
        saveDisabled={!isValid || deleting || (!isCreate && !dirty)}
        showDelete={!isCreate && !showDeleteConfirm}
        onDeleteClick={() => setShowDeleteConfirm(true)}
        deleteConfirm={
          showDeleteConfirm && !isCreate
            ? {
                show: true,
                message: isNewObject
                  ? 'Are you sure you want to delete this model? This will discard your unsaved changes.'
                  : 'Are you sure you want to delete this model? This will mark it for deletion and remove it from YAML when you commit.',
                onConfirm: handleDelete,
                onCancel: () => setShowDeleteConfirm(false),
                deleting,
              }
            : undefined
        }
      />
    </form>
  );
};

export default ModelEditForm;
