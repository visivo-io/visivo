import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PiCheckCircle, PiWarningCircle, PiSpinner } from 'react-icons/pi';
import { getTypeColors } from './objectTypeConfigs';
import { refKindsFor } from './fieldTypes';

// A field nested in a model takes no ref(): the model's columns are read directly.
const NESTED_FIELD_REF_KINDS = refKindsFor('metric', 'expression', { nested: true });
const REF_PATTERN = /\$\{\s*ref\s*\(/;
export const FIELD_VALIDATION_DEBOUNCE_MS = 750;

const STYLES = {
  compact: {
    label: 'block text-xs font-medium text-secondary-600 mb-1',
    input:
      'w-full px-2 py-1.5 text-xs border border-secondary-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-primary-500',
  },
  panel: {
    label: 'block text-sm font-medium text-gray-700 mb-1',
    input:
      'w-full px-3 py-2 text-sm border border-gray-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500',
  },
};

export const FieldTypeBadge = ({ type }) => {
  if (!type) return null;
  const { bg, text } = getTypeColors(type);
  return (
    <span
      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${bg} ${text}`}
      data-testid="detected-type-badge"
    >
      {type === 'metric' ? 'Metric' : 'Dimension'}
    </span>
  );
};

const FieldExpressionEditor = ({
  name,
  expression,
  onNameChange,
  onExpressionChange,
  onValidate,
  onTypeDetected,
  nameDisabled = false,
  autoFocus = false,
  variant = 'compact',
}) => {
  const styles = STYLES[variant] || STYLES.compact;
  const [validationResult, setValidationResult] = useState(null);
  const [isValidating, setIsValidating] = useState(false);
  const [detectedType, setDetectedType] = useState(null);
  const debounceRef = useRef(null);
  const latestRef = useRef(0);
  const onTypeDetectedRef = useRef(onTypeDetected);
  onTypeDetectedRef.current = onTypeDetected;

  useEffect(() => () => debounceRef.current && clearTimeout(debounceRef.current), []);

  const runValidation = useCallback(
    async expr => {
      const run = ++latestRef.current;
      if (!expr.trim() || !onValidate) {
        setValidationResult(null);
        setDetectedType(null);
        return;
      }
      setIsValidating(true);
      let result;
      try {
        result = await onValidate(expr.trim());
      } catch (err) {
        result = { valid: false, error: err.message || 'Validation failed' };
      }
      if (run !== latestRef.current) return;
      setIsValidating(false);
      setValidationResult(result);
      const type = result?.valid ? result.detectedType || null : null;
      setDetectedType(type);
      if (type) onTypeDetectedRef.current?.(type);
    },
    [onValidate]
  );

  const handleExpressionChange = e => {
    const next = e.target.value;
    onExpressionChange(next);
    setValidationResult(null);
    setDetectedType(null);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runValidation(next), FIELD_VALIDATION_DEBOUNCE_MS);
  };

  return (
    <div className="space-y-3" data-testid="field-expression-editor">
      <div>
        <label className={styles.label}>Name</label>
        <input
          type="text"
          value={name}
          onChange={e => onNameChange(e.target.value)}
          placeholder="e.g., total_revenue"
          disabled={nameDisabled}
          autoFocus={autoFocus}
          className={`${styles.input} ${nameDisabled ? 'opacity-60 cursor-not-allowed' : ''}`}
          data-testid="computed-col-name"
        />
      </div>

      <div>
        <label className={styles.label}>SQL Expression</label>
        {/* Plain on purpose: NESTED_FIELD_REF_KINDS is empty, so a ref-insert menu would offer
            insertions the backend rejects. */}
        <textarea
          value={expression}
          onChange={handleExpressionChange}
          placeholder="e.g., SUM(amount) or DATE_TRUNC('month', created_at)"
          rows={3}
          className={`${styles.input} font-mono resize-none`}
          data-testid="computed-col-expression"
        />
        <p className="mt-1 text-[11px] text-secondary-400">
          An aggregate becomes a metric; anything else is a dimension.
        </p>
        {!NESTED_FIELD_REF_KINDS.length && REF_PATTERN.test(expression) && (
          <p
            className="mt-1 text-xs font-medium text-highlight-600"
            data-testid="computed-col-ref-warning"
          >
            References aren&apos;t available here — a field reads columns from its model
            directly. Saving with a <code>ref()</code> will fail.
          </p>
        )}
      </div>

      {isValidating && (
        <div
          className="flex items-center gap-1.5 text-xs text-secondary-400"
          data-testid="validating-indicator"
        >
          <PiSpinner size={14} className="animate-spin" />
          <span>Validating...</span>
        </div>
      )}

      {validationResult && !isValidating && (
        <div
          className={`flex items-start gap-1.5 text-xs ${
            validationResult.valid ? 'text-green-600' : 'text-highlight'
          }`}
          data-testid="validation-result"
        >
          {validationResult.valid ? (
            <PiCheckCircle size={14} className="flex-shrink-0 mt-0.5" />
          ) : (
            <PiWarningCircle size={14} className="flex-shrink-0 mt-0.5" />
          )}
          <span>
            {validationResult.valid ? (
              <>
                Valid expression
                {detectedType && (
                  <span className="ml-1.5">
                    <FieldTypeBadge type={detectedType} />
                  </span>
                )}
              </>
            ) : (
              validationResult.error
            )}
          </span>
        </div>
      )}
    </div>
  );
};

export default FieldExpressionEditor;
