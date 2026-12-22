const decode = segment => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

const segmentsOf = path =>
  String(path ?? '')
    .split('/')
    .filter(Boolean)
    .map(decode);

/** The segments of `pathname` below `base`, or null when it is not under it. */
const below = (pathname, base) => {
  const path = segmentsOf(pathname);
  const prefix = segmentsOf(base);
  return prefix.every((segment, index) => path[index] === segment)
    ? path.slice(prefix.length)
    : null;
};

/**
 * Where View and Edit go from `pathname`, and which of them it is in.
 *
 * A dashboard keeps its place when the mode changes. The mode you are already
 * in links to its own home. The agent page belongs to neither mode.
 */
export const projectModes = ({
  pathname,
  viewBase = '/project',
  editBase = '/workspace',
  agentBase = '/agent',
}) => {
  const inEdit = below(pathname, editBase);
  const inAgent = below(pathname, agentBase);
  const inView = inEdit || inAgent ? null : below(pathname, viewBase);

  const active = inEdit ? 'edit' : inView ? 'view' : null;
  const editing = inEdit?.[0] === 'dashboard' ? inEdit[1] : null;
  const viewing = inView?.[0] ?? null;

  return {
    active,
    agent: Boolean(inAgent),
    dashboard: editing ?? viewing,
    viewTo: editing ? `${viewBase}/${encodeURIComponent(editing)}` : viewBase,
    editTo: viewing ? `${editBase}/dashboard/${encodeURIComponent(viewing)}` : editBase,
  };
};

export default projectModes;
