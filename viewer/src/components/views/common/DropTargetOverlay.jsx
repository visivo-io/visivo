import React from 'react';

const FRAMES = {
  light: {
    available: 'border-2 border-dashed border-primary-300',
    over: 'border-2 border-solid border-primary-500 bg-primary-500/10',
    invalid: 'border-2 border-solid border-highlight-400',
  },
  dark: {
    available: 'border-2 border-dashed border-primary-200',
    over: 'border-2 border-solid border-primary-200 bg-primary-200/15',
    invalid: 'border-2 border-solid border-highlight-300',
  },
};

/**
 * A drop highlight drawn above the target's content, for targets whose content
 * paints over their own outline (the Monaco SQL editor).
 */
const DropTargetOverlay = ({ state, label, tone = 'light', testId = 'drop-target-overlay' }) => {
  const frame = FRAMES[tone]?.[state];
  if (!frame) return null;
  return (
    <div
      data-testid={testId}
      data-drop-state={state}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-20 rounded-sm transition-colors duration-150 ${frame}`}
    >
      {state === 'over' && label && (
        <span
          data-testid={`${testId}-label`}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-primary-500 px-2 py-0.5 text-[11px] font-medium text-white shadow-sm"
        >
          {label}
        </span>
      )}
    </div>
  );
};

export default DropTargetOverlay;
