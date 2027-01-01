import { getViewerBase } from '../../contexts/viewerBase';
import { getViewDescriptor } from '../views/workspace/higherLevelViews';
import { WORKSPACE_BASE, workspaceTargetFromUrl } from '../views/workspace/workspaceUrl';

const decode = segment => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** Where View lives: `/project` in `visivo serve`, the project itself in a deeper mount. */
export const viewHome = () => getViewerBase() || '/project';

/** The open page as a conversation remembers it: an object, or a named view. */
export const agentPage = ({ pathname, search = '' }) => {
  const base = getViewerBase();
  const path = `${pathname.slice(base.length)}${search}` || '/';
  const workspace = `${base}${WORKSPACE_BASE}`;

  if (pathname === workspace || pathname.startsWith(`${workspace}/`)) {
    const target = workspaceTargetFromUrl(pathname, new URLSearchParams(search), workspace);
    // An exploration's URL holds its id, which means nothing in a list.
    if (target.kind === 'tab' && target.tab.type !== 'exploration') {
      return { type: target.tab.type, name: target.tab.name, path };
    }
    const view = target.kind === 'tab' ? 'explorer' : target.view;
    return { label: getViewDescriptor(view)?.label || 'Workspace', path };
  }

  const [dashboard] = pathname.slice(viewHome().length).split('/').filter(Boolean);
  return dashboard
    ? { type: 'dashboard', name: decode(dashboard), path }
    : { label: 'Dashboards', path };
};
