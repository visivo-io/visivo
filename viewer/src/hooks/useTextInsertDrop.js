import { useId } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { dropTargetClass } from '../components/views/common/dropTargetStyles';

export const TEXT_INSERT_DROP = 'text-insert';

/**
 * Make a text input a drop target: a dragged item whose `type` is in `accepts`
 * puts its name in at the cursor (routed by WorkspaceDndContext). `dropState`
 * is 'available' while an accepted item is being dragged anywhere, 'over' while
 * it is over this input, and 'invalid' while another item is over it.
 */
export default function useTextInsertDrop({ accepts, onInsertText, disabled = false }) {
  const id = useId();
  const { setNodeRef, isOver, active } = useDroppable({
    id: `text-insert-${id}`,
    data: { kind: TEXT_INSERT_DROP, accepts, onInsertText },
    disabled,
  });
  const draggedType = active?.data?.current?.type;
  let dropState = null;
  if (!disabled && draggedType) {
    const accepted = accepts.includes(draggedType);
    if (isOver) dropState = accepted ? 'over' : 'invalid';
    else if (accepted) dropState = 'available';
  }
  return { setNodeRef, dropState };
}

export const dropHighlightClass = dropTargetClass;
