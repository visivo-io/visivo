import React from 'react';
import RemoveIcon from '@mui/icons-material/Remove';

/**
 * One entry in a form's repeatable list: an insight's interactions, a model's
 * fields. A titled grey card with a remove button and the entry's inputs.
 */
const RepeatableItemCard = ({
  title,
  headerExtra,
  onRemove,
  removeTitle = 'Remove',
  children,
  'data-testid': dataTestId,
}) => (
  <div
    className="p-3 border border-gray-200 rounded-lg space-y-3 bg-gray-50"
    data-testid={dataTestId}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate text-xs font-medium text-gray-600">{title}</span>
      <div className="flex flex-shrink-0 items-center gap-2">
        {headerExtra}
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
            title={removeTitle}
          >
            <RemoveIcon fontSize="small" />
          </button>
        )}
      </div>
    </div>
    {children}
  </div>
);

export default RepeatableItemCard;
