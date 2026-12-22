import { projectModes } from './projectModes';

describe('projectModes, local paths', () => {
  it.each([
    ['/project', 'view'],
    ['/project/Sales', 'view'],
    ['/workspace', 'edit'],
    ['/workspace/exploration/exp_1', 'edit'],
    ['/workspace/runs', 'edit'],
    ['/agent', null],
    ['/agent/c1', null],
    ['/', null],
    ['/workspacey', null],
  ])('%s is in mode %s', (pathname, active) => {
    expect(projectModes({ pathname }).active).toBe(active);
  });

  it('keeps the dashboard when the mode changes', () => {
    expect(projectModes({ pathname: '/project/Sales%20%26%20Ops' }).editTo).toBe(
      '/workspace/dashboard/Sales%20%26%20Ops'
    );
    expect(projectModes({ pathname: '/workspace/dashboard/Sales%20%26%20Ops' }).viewTo).toBe(
      '/project/Sales%20%26%20Ops'
    );
  });

  it('links the mode you are in to its home', () => {
    expect(projectModes({ pathname: '/project/Sales' }).viewTo).toBe('/project');
    expect(projectModes({ pathname: '/workspace/dashboard/Sales' }).editTo).toBe('/workspace');
  });

  it('survives a malformed escape in the URL', () => {
    expect(projectModes({ pathname: '/project/100%' }).dashboard).toBe('100%');
  });
});

describe('projectModes, a host that mounts the project under a prefix', () => {
  const base = '/acme/main/my project';
  const at = pathname =>
    projectModes({
      pathname,
      viewBase: base,
      editBase: `${base}/workspace`,
      agentBase: `${base}/agent`,
    });

  it('matches an encoded URL against a decoded base', () => {
    expect(at('/acme/main/my%20project')).toMatchObject({ active: 'view', dashboard: null });
    expect(at('/acme/main/my%20project/workspace').active).toBe('edit');
  });

  it('does not read the agent page as a dashboard named agent', () => {
    expect(at('/acme/main/my%20project/agent/c1')).toMatchObject({
      active: null,
      dashboard: null,
    });
  });

  it('keeps the dashboard', () => {
    expect(at('/acme/main/my%20project/Sales').editTo).toBe(`${base}/workspace/dashboard/Sales`);
  });
});
