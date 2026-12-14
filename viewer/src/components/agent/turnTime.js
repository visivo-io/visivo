/** When a turn was sent, as "Dec 14, 3:20 PM", with the year when it is not this one. */
export const turnTime = (iso, now = new Date()) => {
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime())) return '';
  return at.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
};

export default turnTime;
