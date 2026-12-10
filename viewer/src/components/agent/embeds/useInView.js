import { useEffect, useState } from 'react';

/**
 * True once the element has come within `margin` of the viewport, and true
 * from then on: a card that loaded keeps its data when scrolled away.
 */
export default function useInView(ref, margin = '200px') {
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !ref.current) return undefined;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: margin }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, margin, seen]);
  return seen;
}
