import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { PiPlus, PiX, PiWarningCircle } from 'react-icons/pi';
import { recordOnboardingAction } from '../onboarding/onboardingState';
import FieldExpressionEditor from '../views/common/FieldExpressionEditor';
import useEscapeToClose from '../../hooks/useEscapeToClose';

const AddComputedColumnPopover = ({
  onAdd,
  onUpdate,
  onValidate,
  existingNames,
  editColumn,
  onEditClose,
  anchorElement,
  placement = 'above',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [expression, setExpression] = useState('');
  const [duplicateError, setDuplicateError] = useState(null);
  const [detectedType, setDetectedType] = useState(null);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);

  const isEditMode = !!editColumn;

  // Open in edit mode when editColumn is set
  useEffect(() => {
    if (editColumn) {
      setName(editColumn.name);
      setExpression(editColumn.expression);
      setDetectedType(editColumn.type);
      setDuplicateError(null);
      setIsOpen(true);
    }
  }, [editColumn]);

  // Position the popover relative to anchor
  useEffect(() => {
    if (!isOpen) return;
    const el = isEditMode ? anchorElement : buttonRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPopoverPos({
      top: placement === 'below' ? rect.bottom + 4 : rect.top,
      left: rect.right,
    });
  }, [isOpen, isEditMode, anchorElement, placement]);

  // Keep a ref to the latest handleCancel so outside-click always uses current version
  const handleCancelRef = useRef(null);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (e) => {
      if (
        popoverRef.current && !popoverRef.current.contains(e.target) &&
        buttonRef.current && !buttonRef.current.contains(e.target)
      ) {
        handleCancelRef.current?.();
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [isOpen]);

  const handleExpressionChange = next => {
    setExpression(next);
    setDetectedType(null);
  };

  const resetForm = () => {
    setName('');
    setExpression('');
    setDuplicateError(null);
    setDetectedType(null);
  };

  const handleAdd = () => {
    if (!name.trim() || !expression.trim()) return;
    if (existingNames?.has(name.trim())) {
      setDuplicateError(`A field named "${name.trim()}" already exists`);
      return;
    }
    const type = detectedType || 'dimension';
    onAdd({ name: name.trim(), expression: expression.trim(), type });
    // Tap for the analytics_engineer "Define a Metric on a Model"
    // checklist row. A computed column on a Model IS a re-usable
    // measure (it's exactly what the row's why-text describes).
    recordOnboardingAction('metric_defined');
    resetForm();
    setIsOpen(false);
  };

  const handleSave = () => {
    if (!name.trim() || !expression.trim()) return;
    const type = detectedType || editColumn?.type || 'dimension';
    onUpdate?.({ name: name.trim(), expression: expression.trim(), type });
    resetForm();
    setIsOpen(false);
    onEditClose?.();
  };

  const handleCancel = useCallback(() => {
    resetForm();
    setIsOpen(false);
    if (isEditMode) {
      onEditClose?.();
    }
  }, [isEditMode, onEditClose]);

  handleCancelRef.current = handleCancel;

  useEscapeToClose(isOpen, () => {
    handleCancel();
    (isEditMode ? anchorElement : buttonRef.current)?.focus?.();
  });

  const popoverContent = isOpen && createPortal(
    <div
      ref={popoverRef}
      className="fixed z-[9999] bg-white border border-secondary-200 rounded-lg shadow-lg p-4 w-80"
      style={{
        top: popoverPos.top,
        left: popoverPos.left,
        transform: placement === 'below' ? 'translate(-100%, 0)' : 'translate(-100%, -100%)',
      }}
      data-testid="add-computed-column-popover"
    >
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-medium text-secondary-800">
          {isEditMode ? 'Edit field' : 'Add field'}
        </span>
        <button
          type="button"
          onClick={handleCancel}
          className="p-0.5 text-secondary-400 hover:text-secondary-600"
          data-testid="popover-close"
        >
          <PiX size={14} />
        </button>
      </div>

      <div className="space-y-3">
        <FieldExpressionEditor
          name={name}
          expression={expression}
          onNameChange={next => {
            setName(next);
            setDuplicateError(null);
          }}
          onExpressionChange={handleExpressionChange}
          onValidate={onValidate}
          onTypeDetected={setDetectedType}
          nameDisabled={isEditMode}
        />

        {duplicateError && (
          <div className="flex items-start gap-1.5 text-xs text-highlight" data-testid="duplicate-error">
            <PiWarningCircle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{duplicateError}</span>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={isEditMode ? handleSave : handleAdd}
            disabled={!name.trim() || !expression.trim()}
            className="px-3 py-1.5 text-xs font-medium text-white bg-primary hover:bg-primary-700 rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            data-testid={isEditMode ? 'save-btn' : 'add-btn'}
          >
            {isEditMode ? 'Save' : 'Add'}
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="px-3 py-1.5 text-xs font-medium text-secondary-500 hover:text-secondary-700 transition-colors"
            data-testid="cancel-btn"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="p-1 rounded hover:bg-secondary-200 text-secondary-400 hover:text-secondary-600 transition-colors"
        title="Add field"
        data-testid="add-computed-column-btn"
        data-onb-target="metric-add-button"
      >
        <PiPlus size={14} />
      </button>
      {popoverContent}
    </div>
  );
};

export default AddComputedColumnPopover;
