import React, { useState, useEffect, useCallback } from 'react';
import useFormBaseline from '../../../hooks/useFormBaseline';
import useStore, { ObjectStatus } from '../../../stores/store';
import { ButtonOutline } from '../../styled/Button';
import SourceTypeSelector from '../../sources/SourceTypeSelector';
import { valuesForNewType } from '../../sources/sourceTypeChange';
import SourceFormGenerator, { getSourceSchema } from '../../sources/SourceFormGenerator';
import { canTestConnection, CONNECTION_TEST_UNAVAILABLE } from './sourceCapabilities';
import CircularProgress from '@mui/material/CircularProgress';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { FormInput, FormFooter, FormAlert, FormLayout } from '../../styled/FormComponents';
import { validateName } from './namedModel';
import { getTypeByValue } from './objectTypeConfigs';
import { isEmbeddedObject } from './embeddedObjectUtils';
import { BackNavigationButton } from '../../styled/BackNavigationButton';
import SeedsEditor, { isFileSeed, sourceTypeSupportsSeeds } from './SeedsEditor';
import useRenameFlow from '../../../hooks/useRenameFlow';
import RenameImpactDialog from '../workspace/RenameImpactDialog';
import { storeTypedSecrets } from '../../../api/secrets';

/**
 * SourceEditForm - Form component for editing/creating sources
 *
 * Props:
 * - source: Source object to edit (null for create mode)
 * - isCreate: Whether in create mode
 * - onClose: Callback to close the panel
 * - onSave: Function(type, name, config) - Unified save callback
 * - onGoBack: Callback to navigate back to parent (for embedded sources)
 */
const SourceEditForm = ({ source, isCreate, onClose, onSave, onGoBack, onDirtyChange }) => {
  const {
    deleteSource,
    testConnection,
    connectionStatus,
    clearConnectionStatus,
    checkCommitStatus,
  } = useStore();
  // Tells us whether the serving process shares a filesystem with the project,
  // which is what decides if a file-backed source can be reached at all.
  const capabilities = useStore(state => state.capabilities);
  // Re-reads the account's secret names so the picker can pick up one added
  // on the secrets page in another tab.
  const refreshCapabilities = useStore(state => state.fetchCapabilities);
  const projectId = useStore(state => state.project?.id ?? null);
  // What was stored on the last Test or Save, for the field hints.
  const [storedCredentials, setStoredCredentials] = useState([]);

  // Form state
  const [name, setName] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [formValues, setFormValues] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const isEditMode = !!source && !isCreate;

  const recordName = source?.name || '';

  const rename = useRenameFlow({ type: 'source', recordName, name, onCancel: setName });
  const isNewObject = source?.status === ObjectStatus.NEW;
  const isEmbedded = isEmbeddedObject(source);
  const parentName = source?._embedded?.parentName;

  // VIS-1133: the saved source, as form state.
  const applyValues = useCallback(values => {
    setName(values.name);
    setSourceType(values.sourceType);
    setFormValues(values.formValues);
  }, []);
  // Per-object drafts: unsaved edits survive navigating away and reloads.
  // Embedded sources (inline on a model) have no standalone identity.
  const draftKey = isEditMode && !isEmbedded && source?.name ? `source:${source.name}` : undefined;
  const { seed, discard, isDirtyAgainst } = useFormBaseline(applyValues, draftKey);

  // Initialize form when source changes
  useEffect(() => {
    if (source) {
      const configToUse = source.config;
      if (configToUse) {
        const { name: _, type: __, ...formProps } = configToUse;
        seed({
          name: source.name || '',
          sourceType: configToUse.type || '',
          formValues: formProps,
        });
      } else {
        // Fallback for flat source objects — restore the type from the flat
        // object too, otherwise a config-less source renders the "select a
        // source type" placeholder instead of its connection fields.
        const {
          name: _,
          type: __,
          status: ___,
          config: ____,
          _embedded: _____,
          ...formProps
        } = source;
        seed({
          name: source.name || '',
          sourceType: source.type || '',
          formValues: formProps,
        });
      }
    } else if (isCreate) {
      seed({ name: '', sourceType: '', formValues: {} });
    }
    setErrors({});
    setSaveError(null);
    // Re-seeding on `seed` would wipe the user's in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, isCreate]);

  const dirty = isDirtyAgainst({ name, sourceType, formValues });

  // Report upward so the tab strip's unsaved dot and its guarded close reflect
  // real edits (VIS-1133) — the rail clears it on unmount.
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Clear connection status when panel closes
  useEffect(() => {
    return () => {
      if (name) {
        clearConnectionStatus(name);
      }
    };
  }, [name, clearConnectionStatus]);

  const validateForm = () => {
    const newErrors = {};

    // Skip name validation for embedded sources (they don't have names)
    if (!isEmbedded) {
      const nameError = validateName(name);
      if (nameError) {
        newErrors.name = nameError;
      }
    }

    if (!sourceType) {
      newErrors.type = 'Source type is required';
    }

    // Validate required fields based on schema
    const schema = getSourceSchema(sourceType);
    schema.fields.forEach(field => {
      if (field.required && !formValues[field.name]) {
        newErrors[field.name] = `${field.label} is required`;
      }
    });

    const incomplete = (formValues.seeds || []).some(seed =>
      isFileSeed(seed)
        ? !seed.file.trim()
        : !seed.table_name?.trim() || !(seed.args || []).some(arg => arg.trim())
    );
    if (incomplete) {
      newErrors.seeds =
        'Every file seed needs a file path, and every command seed a table name and a command';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  /** Drop the blank arg rows, and a file seed's blank table name so the server derives one. */
  const cleanedSeeds = () =>
    (formValues.seeds || []).map(seed => {
      if (!isFileSeed(seed)) {
        return { ...seed, args: (seed.args || []).filter(arg => arg.trim()) };
      }
      const { table_name, ...fileSeed } = seed;
      return {
        ...fileSeed,
        file: seed.file.trim(),
        ...(table_name?.trim() ? { table_name } : {}),
      };
    });

  /**
   * Store typed secrets first, so neither the test job nor the draft ever holds
   * one. The form then shows the references.
   */
  const prepareCredentials = async config => {
    if (!config.name) return config;
    const { source: prepared, credentials } = await storeTypedSecrets(config, {
      taken: capabilities?.secret_keys ?? [],
      projectId,
    });
    if (!credentials.length) return config;
    const references = Object.fromEntries(credentials.map(c => [c.field, c.reference]));
    setFormValues(values => ({ ...values, ...references }));
    setStoredCredentials(credentials);
    refreshCapabilities?.();
    return prepared;
  };

  const handleTestConnection = async () => {
    if (!validateForm()) return;

    setSaveError(null);
    let config;
    try {
      config = await prepareCredentials({ name, type: sourceType, ...formValues });
    } catch (error) {
      setSaveError(error.message);
      return;
    }
    await testConnection(config);
  };

  // A file-backed source only resolves where its file lives. In cloud there is
  // no such file, so the test can only fail in a way that says nothing about
  // the config — don't offer it.
  const connectionTestable = canTestConnection({ type: sourceType, ...formValues }, capabilities);

  const persist = async nameToSave => {
    setSaving(true);
    setSaveError(null);

    // Build config - embedded sources don't include name. `seeds` is omitted
    // entirely when empty so a source that never had one keeps the same shape.
    const values = { ...formValues };
    const seeds = sourceTypeSupportsSeeds(sourceType) ? cleanedSeeds() : [];
    if (seeds.length) {
      values.seeds = seeds;
    } else {
      delete values.seeds;
    }
    let config = isEmbedded
      ? { type: sourceType, ...values }
      : { name: nameToSave, type: sourceType, ...values };
    try {
      config = await prepareCredentials(config);
    } catch (error) {
      setSaving(false);
      setSaveError(error.message);
      return false;
    }

    // Call unified save - parent handles embedded vs standalone routing
    const result = await onSave('source', nameToSave, config);

    setSaving(false);

    if (!result?.success) {
      setSaveError(result?.error || 'Failed to save source');
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!validateForm()) return;
    if (isEditMode && rename.nameChanged) {
      await rename.start(() => persist(recordName));
      return;
    }
    await persist(name);
  };

  const handleDelete = async () => {
    setDeleting(true);
    const result = await deleteSource(source.name);
    setDeleting(false);

    if (result.success) {
      await checkCommitStatus();
      // Optional: the right rail supplies it to close the tab, a modal host
      // to dismiss itself. Calling it unguarded threw when neither did.
      onClose?.();
    } else {
      setSaveError(result.error || 'Failed to delete source');
      setShowDeleteConfirm(false);
    }
  };

  const currentConnectionStatus = connectionStatus[name || 'new'];

  return (
    <>
      <FormLayout>
        {/* Embedded source back navigation */}
        {isEmbedded && onGoBack && (
          <BackNavigationButton
            onClick={onGoBack}
            typeConfig={getTypeByValue('model')}
            label="Model"
            name={parentName}
          />
        )}

        {/* Name field - hidden for embedded sources */}
        {!isEmbedded && (
          <FormInput
            id="sourceName"
            label="Source Name"
            value={name}
            onChange={e => setName(e.target.value)}
            disabled={isEditMode && !rename.supported}
            required
            error={errors.name}
          />
        )}

        {/* Source Type Selector — switchable even when editing an existing
              source (VIS-1208). The name stays locked (it's the record key), but
              the type isn't: changing it swaps to the new type's connection
              fields below. Only the type-specific values are reset; the name is
              kept. */}
        <div>
          <SourceTypeSelector
            value={sourceType}
            onChange={type => {
              setSourceType(type);
              setFormValues(valuesForNewType(sourceType, type, formValues));
            }}
          />
          {errors.type && <p className="mt-1 text-xs text-red-500">{errors.type}</p>}
        </div>

        {/* Dynamic Form Fields */}
        <SourceFormGenerator
          sourceType={sourceType}
          values={formValues}
          onChange={setFormValues}
          errors={errors}
          secretsRequired={capabilities?.secrets_required ?? false}
          canTypeSecrets={capabilities?.can_create_secrets ?? false}
          secretKeys={capabilities?.secret_keys ?? []}
          secretsUrl={capabilities?.secrets_url}
          onRefreshSecrets={refreshCapabilities}
          storedCredentials={storedCredentials}
        />

        {/* Test Connection sits directly under the connection properties it
              tests and above the status it produces — properties, test, result
              — with seeds after, since a seed is not a connection property.
              Not in the footer: that is shared by every object type and no
              other one can test a connection, so a source-only action there
              both widened the footer past a narrow rail and put the button a
              long way from the fields it acts on. */}
        <div>
          <ButtonOutline
            type="button"
            onClick={handleTestConnection}
            disabled={
              !sourceType || currentConnectionStatus?.status === 'testing' || !connectionTestable
            }
            title={connectionTestable ? undefined : CONNECTION_TEST_UNAVAILABLE}
            className="text-sm whitespace-nowrap"
          >
            Test Connection
          </ButtonOutline>
        </div>

        {/* Connection Status */}
        {currentConnectionStatus && (
          <div
            className={`
            flex items-center gap-2 p-3 rounded-md text-sm
            ${
              currentConnectionStatus.status === 'connected'
                ? 'bg-green-50 text-green-700'
                : currentConnectionStatus.status === 'testing'
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-red-50 text-red-700'
            }
          `}
          >
            {currentConnectionStatus.status === 'testing' && (
              <>
                <CircularProgress size={16} />
                <span>Testing connection...</span>
              </>
            )}
            {currentConnectionStatus.status === 'connected' && (
              <>
                <CheckCircleIcon fontSize="small" />
                <span>Connection successful</span>
              </>
            )}
            {currentConnectionStatus.status === 'failed' && (
              <>
                <ErrorOutlineIcon fontSize="small" />
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  Connection failed: {currentConnectionStatus.error}
                </span>
              </>
            )}
          </div>
        )}

        {/* Seeds — only on source types the backend accepts them on */}
        {sourceTypeSupportsSeeds(sourceType) && (
          <div>
            <SeedsEditor
              seeds={formValues.seeds}
              onChange={seeds => setFormValues({ ...formValues, seeds })}
            />
            {errors.seeds && <p className="mt-1 text-xs text-red-500">{errors.seeds}</p>}
          </div>
        )}

        {saveError && <FormAlert variant="error">{saveError}</FormAlert>}
      </FormLayout>

      {rename.dialogProps && <RenameImpactDialog {...rename.dialogProps} />}

      <FormFooter
        onCancel={isEditMode ? discard : onClose}
        onSave={handleSave}
        saving={saving}
        cancelLabel={isEditMode ? 'Discard' : 'Cancel'}
        cancelDisabled={isEditMode && (!dirty || saving || deleting)}
        saveDisabled={isEditMode && !dirty}
        showDelete={isEditMode && !showDeleteConfirm && !isEmbedded}
        onDeleteClick={() => setShowDeleteConfirm(true)}
        deleteConfirm={
          showDeleteConfirm && isEditMode && !isEmbedded
            ? {
                show: true,
                message: isNewObject
                  ? 'Are you sure you want to delete this source? This will discard your unsaved changes.'
                  : 'Are you sure you want to delete this source? This will mark it for deletion and remove it from YAML when you commit.',
                onConfirm: handleDelete,
                onCancel: () => setShowDeleteConfirm(false),
                deleting,
              }
            : null
        }
      />
    </>
  );
};

export default SourceEditForm;
