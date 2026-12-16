import React, { useState, useEffect, useCallback, useMemo } from 'react';
import useFormBaseline from '../../../hooks/useFormBaseline';
import SqlMonacoEditor from '../../explorer/SqlMonacoEditor';
import { resolveModelSourceName } from '../../../utils/resolveModelSourceName';
import useStore from '../../../stores/store';
import RefSelector from './RefSelector';
import { FormInput, FormAlert, FormLayout, FormFooter } from '../../styled/FormComponents';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import { getTypeByValue } from './objectTypeConfigs';
import FieldExpressionEditor, { FieldTypeBadge } from './FieldExpressionEditor';
import { getSourceDialect } from '../../../stores/explorerStore';
import useRenameFlow from '../../../hooks/useRenameFlow';
import RenameImpactDialog from '../workspace/RenameImpactDialog';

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
  // The open field row, as {kind, index}; UI-only, not an unsaved change.
  const [expandedField, setExpandedField] = useState(null);
  const validateExpression = useStore(state => state.validateExplorerExpression);
  const pendingFields = useStore(state => state.workspaceModelPendingFields);
  const takeWorkspaceModelFields = useStore(state => state.takeWorkspaceModelFields);
  const deleteModel = useStore(state => state.deleteModel);
  const checkCommitStatus = useStore(state => state.checkCommitStatus);
  const fetchSources = useStore(state => state.fetchSources);
  const sources = useStore(state => state.sources);
  const defaults = useStore(state => state.defaults);
  const fetchDefaults = useStore(state => state.fetchDefaults);
  const setWorkspaceModelSqlDraft = useStore(state => state.setWorkspaceModelSqlDraft);
  const clearWorkspaceModelSqlDraft = useStore(state => state.clearWorkspaceModelSqlDraft);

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
  const [dimensions, setDimensions] = useState([]); // Inline dimensions
  const [metrics, setMetrics] = useState([]); // Inline metrics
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

  const listOf = kind => (kind === 'metric' ? metrics : dimensions);
  const setListOf = kind => (kind === 'metric' ? setMetrics : setDimensions);
  const updateField = (kind, index, patch) =>
    setListOf(kind)(listOf(kind).map((f, i) => (i === index ? { ...f, ...patch } : f)));
  const removeField = (kind, index) => {
    setListOf(kind)(listOf(kind).filter((_, i) => i !== index));
    setExpandedField(null);
  };
  const moveField = (kind, index, toKind) => {
    if (kind === toKind) return;
    const field = listOf(kind)[index];
    if (!field) return;
    setListOf(kind)(listOf(kind).filter((_, i) => i !== index));
    setListOf(toKind)([...listOf(toKind), field]);
    if (expandedField?.kind === kind && expandedField?.index === index) {
      setExpandedField({ kind: toKind, index: listOf(toKind).length });
    }
  };
  const addField = () => {
    setDimensions([...dimensions, { name: '', expression: '' }]);
    setExpandedField({ kind: 'dimension', index: dimensions.length });
  };
  const fields = [
    ...metrics.map((field, index) => ({ kind: 'metric', index, field })),
    ...dimensions.map((field, index) => ({ kind: 'dimension', index, field })),
  ];

  // VIS-1133: the saved model, as form state.
  const applyValues = useCallback(values => {
    setName(values.name);
    setSql(values.sql);
    setSource(values.source);
    setDimensions(values.dimensions);
    setMetrics(values.metrics);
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

  useEffect(() => {
    if (isCreate || !model?.name || !takeWorkspaceModelFields) return;
    if (!pendingFields?.some(f => f.model === model.name)) return;
    const taken = takeWorkspaceModelFields(model.name);
    const toEntry = ({ name: fieldName, expression }) => ({ name: fieldName, expression });
    const newMetrics = taken.filter(f => f.type === 'metric').map(toEntry);
    const newDimensions = taken.filter(f => f.type !== 'metric').map(toEntry);
    if (newMetrics.length) setMetrics(current => [...current, ...newMetrics]);
    if (newDimensions.length) setDimensions(current => [...current, ...newDimensions]);
  }, [isCreate, model?.name, pendingFields, takeWorkspaceModelFields]);

  const dirty = isDirtyAgainst({ name, sql, source, dimensions, metrics });

  // VIS-1221: mirror the live SQL into the store so the center-canvas
  // ModelPreview's Run executes what's in the editor, not the saved config.sql.
  // Cleared on unmount so a non-editing preview falls back to the saved SQL.
  useEffect(() => {
    if (name) setWorkspaceModelSqlDraft(name, sql);
  }, [name, sql, setWorkspaceModelSqlDraft]);
  useEffect(() => {
    return () => clearWorkspaceModelSqlDraft();
  }, [clearWorkspaceModelSqlDraft]);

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
    <form onSubmit={handleFormSubmit} className="flex h-full flex-col">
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
          <div className="border border-gray-300 rounded-md overflow-hidden">
            <SqlMonacoEditor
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
              <div className="space-y-1">
                {fields.map(({ kind, index, field }) => {
                  const typeConfig = getTypeByValue(kind);
                  const Icon = typeConfig?.icon;
                  const isOpen = expandedField?.kind === kind && expandedField?.index === index;
                  return (
                    <div key={`${kind}-${index}`} className="space-y-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedField(isOpen ? null : { kind, index })}
                          className={`flex-1 min-w-0 flex items-center gap-2 px-3 py-2 rounded-md border transition-colors text-left ${typeConfig?.colors?.node || 'bg-gray-50 border-gray-200'} ${typeConfig?.colors?.bgHover || 'hover:bg-gray-100'}`}
                        >
                          {Icon && <Icon fontSize="small" className={typeConfig?.colors?.text || 'text-gray-600'} />}
                          <span className={`text-sm font-medium truncate ${typeConfig?.colors?.text || 'text-gray-700'}`}>
                            {field.name || 'New field'}
                          </span>
                          <span className="ml-auto flex-shrink-0">
                            <FieldTypeBadge type={kind} />
                          </span>
                          <ChevronRightIcon fontSize="small" className={`flex-shrink-0 ${typeConfig?.colors?.text || 'text-gray-600'}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeField(kind, index)}
                          className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                          title="Remove field"
                        >
                          <RemoveIcon fontSize="small" />
                        </button>
                      </div>
                      {isOpen && (
                        <div
                          className="space-y-3 rounded-md border border-gray-200 bg-gray-50 p-3"
                          data-testid="field-editor"
                        >
                          <FieldExpressionEditor
                            name={field.name || ''}
                            expression={field.expression || ''}
                            onNameChange={next => updateField(kind, index, { name: next })}
                            onExpressionChange={next =>
                              updateField(kind, index, { expression: next })
                            }
                            onValidate={validateField}
                            onTypeDetected={type => moveField(kind, index, type)}
                          />
                          <div>
                            <label className="mb-1 block text-xs font-medium text-secondary-600">
                              Description <span className="font-normal text-gray-400">(optional)</span>
                            </label>
                            <FormInput
                              type="text"
                              value={field.description || ''}
                              onChange={e =>
                                updateField(kind, index, { description: e.target.value })
                              }
                              data-testid="field-description"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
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
