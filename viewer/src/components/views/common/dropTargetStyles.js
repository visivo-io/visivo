// The outline is always declared but transparent at rest, so a state change only
// fades its colour; inset so neighbouring targets' outlines never touch.
export const DROP_TARGET_BASE =
  'outline-2 -outline-offset-2 transition-[outline-color,background-color] duration-150';

export const DROP_TARGET_CLASSES = {
  available: 'outline-dashed outline-primary-300',
  over: 'outline-solid outline-primary-500 !bg-primary-50',
  invalid: 'outline-solid outline-highlight-400',
};

export const dropTargetClass = state => {
  const stateClass = DROP_TARGET_CLASSES[state];
  return `${DROP_TARGET_BASE} ${stateClass || 'outline-transparent'}`;
};

/**
 * 'available' while an accepted item is dragged anywhere, 'over' while it is
 * over the target, 'invalid' while another item is over it, otherwise null.
 */
export const dropTargetState = ({ isOver, draggedType, accepts, enabled = true }) => {
  if (!enabled || !draggedType) return null;
  const accepted = accepts(draggedType);
  if (isOver) return accepted ? 'over' : 'invalid';
  return accepted ? 'available' : null;
};
