import { useEffect, useState } from 'react';

/**
 * The width of the element in `ref`, kept current with a ResizeObserver.
 *
 * Infinity where there is no ResizeObserver, so a layout chosen from it
 * defaults to the wide one.
 */
export const useContainerWidth = ref => {
  const [width, setWidth] = useState(Infinity);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
};

export default useContainerWidth;
