const OUTLINE = 'outline-2 outline-offset-2 transition-[outline-color,background-color]';

export const DROP_TARGET_CLASSES = {
  available: `${OUTLINE} outline-dashed outline-primary-300`,
  over: `${OUTLINE} outline-solid outline-primary-500 !bg-primary-50`,
  invalid: `${OUTLINE} outline-solid outline-highlight-400`,
};

export const dropTargetClass = state => DROP_TARGET_CLASSES[state] || '';
