import { setViewerBase } from '../../contexts/viewerBase';
import { agentPage, viewHome } from './agentPage';

afterEach(() => setViewerBase(''));

const MOUNT = '/acme/main/sales data';

test.each([
  ['/project', '', { label: 'Dashboards', path: '/project' }],
  ['/project/Q1%20sales', '', { type: 'dashboard', name: 'Q1 sales', path: '/project/Q1%20sales' }],
  ['/workspace', '', { label: 'Project', path: '/workspace' }],
  ['/workspace/runs', '?run=r1', { label: 'Runs', path: '/workspace/runs?run=r1' }],
  ['/workspace/exploration/e1', '', { label: 'Explorer', path: '/workspace/exploration/e1' }],
  ['/workspace/dashboard/ops', '', { type: 'dashboard', name: 'ops', path: '/workspace/dashboard/ops' }],
  [
    '/workspace',
    '?edit=chart%3Arevenue',
    { type: 'chart', name: 'revenue', path: '/workspace?edit=chart%3Arevenue' },
  ],
])('%s%s', (pathname, search, page) => {
  expect(agentPage({ pathname, search })).toEqual(page);
});

test('in a deeper mount the dashboards sit at the project, and paths leave the mount out', () => {
  setViewerBase(MOUNT);
  expect(viewHome()).toBe(MOUNT);
  expect(agentPage({ pathname: MOUNT })).toEqual({ label: 'Dashboards', path: '/' });
  expect(agentPage({ pathname: `${MOUNT}/ops` })).toEqual({
    type: 'dashboard',
    name: 'ops',
    path: '/ops',
  });
  expect(agentPage({ pathname: `${MOUNT}/workspace/runs` })).toEqual({
    label: 'Runs',
    path: '/workspace/runs',
  });
});
