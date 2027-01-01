import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { futureFlags } from '../../router-config';
import { useMediaQuery } from '@mui/material';
import TopNav from './TopNav';

// TopNav derives its narrow (mobile) variant from MUI's useMediaQuery; mock it
// so tests can drive both the desktop and narrow layouts deterministically.
jest.mock('@mui/material', () => {
  const actual = jest.requireActual('@mui/material');
  return { ...actual, useMediaQuery: jest.fn(() => false) };
});

const renderNav = (props = {}, initialEntries = ['/workspace']) =>
  render(
    <MemoryRouter initialEntries={initialEntries} future={futureFlags}>
      <TopNav {...props} />
    </MemoryRouter>
  );

describe('TopNav', () => {
  beforeEach(() => {
    useMediaQuery.mockImplementation(() => false);
  });

  describe('View | Edit', () => {
    it('replaces the four tool icons with two modes', () => {
      renderNav();
      const modes = within(screen.getByRole('group', { name: 'Mode' })).getAllByRole('link');
      expect(modes.map(mode => mode.textContent)).toEqual(['View', 'Edit']);
      ['Workspace', 'Runs', 'Dashboards'].forEach(label =>
        expect(screen.queryByTitle(label)).not.toBeInTheDocument()
      );
    });

    it.each([
      ['/workspace', 'Edit'],
      ['/workspace/exploration/exp_a1b2c3', 'Edit'],
      ['/workspace/runs', 'Edit'],
      ['/workspace?edit=chart:revenue', 'Edit'],
      ['/project', 'View'],
      ['/project/Sales', 'View'],
    ])('%s is in %s', (path, label) => {
      renderNav({}, [path]);
      const current = within(screen.getByTestId('mode-switch'))
        .getAllByRole('link')
        .filter(mode => mode.getAttribute('aria-current') === 'page');
      expect(current.map(mode => mode.textContent)).toEqual([label]);
    });

    it('keeps you on the dashboard you are looking at', () => {
      renderNav({}, ['/project/Sales']);
      expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute(
        'href',
        '/workspace/dashboard/Sales'
      );
    });

    it('lets the host act on Edit instead of linking', () => {
      const onClick = jest.fn();
      renderNav({
        modes: [
          { id: 'view', label: 'View', to: '/x' },
          { id: 'edit', label: 'Edit', onClick },
        ],
        activeMode: 'view',
      });
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('does not act twice while the host is busy', () => {
      const onClick = jest.fn();
      renderNav({
        modes: [
          { id: 'view', label: 'View', to: '/x' },
          { id: 'edit', label: 'Edit', onClick, disabled: true },
        ],
        activeMode: 'view',
      });
      expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    });

    it('draws no control for one mode, and keeps the project segment', () => {
      renderNav({
        modes: [{ id: 'view', label: 'View', to: '/x' }],
        activeMode: 'view',
        currentProject: { id: 'p', name: 'Alpha' },
      });
      expect(screen.queryByTestId('mode-switch')).not.toBeInTheDocument();
      expect(screen.getByText('Alpha')).toBeInTheDocument();
    });
  });

  describe('Agent button', () => {
    it('is pressed on an encoded URL, and can run an action where there is no page yet', () => {
      renderNav({ agent: { to: '/acme/main/my project/agent' } }, ['/acme/main/my%20project/agent']);
      expect(screen.getByTestId('top-nav-agent')).toHaveAttribute('aria-current', 'page');
      const onClick = jest.fn();
      renderNav({ agent: { onClick } });
      fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
      expect(onClick).toHaveBeenCalled();
    });

    it('points at the agent page and is pressed there, with neither mode lit', () => {
      renderNav({}, ['/agent/c1']);
      const agent = screen.getByRole('link', { name: 'Agent' });
      expect(agent).toHaveAttribute('href', '/agent');
      expect(agent).toHaveAttribute('aria-current', 'page');
      expect(screen.getByTestId('mode-view')).not.toHaveAttribute('aria-current');
      expect(screen.getByTestId('mode-edit')).not.toHaveAttribute('aria-current');
    });

    it('is not pressed elsewhere', () => {
      renderNav();
      expect(screen.getByRole('link', { name: 'Agent' })).not.toHaveAttribute('aria-current');
    });

    it('toggles: pressed while the column is open, and the current page on the agent page', () => {
      const { unmount } = renderNav({ agent: { onClick: jest.fn(), pressed: true } });
      const open = screen.getByRole('button', { name: 'Agent' });
      expect(open).toHaveAttribute('aria-pressed', 'true');
      expect(open).not.toHaveAttribute('aria-current');
      unmount();
      renderNav({ agent: { onClick: jest.fn(), pressed: false, current: true } });
      expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-current', 'page');
    });

    it('is absent when the host passes null', () => {
      renderNav({ agent: null });
      expect(screen.queryByRole('link', { name: 'Agent' })).not.toBeInTheDocument();
    });
  });

  it('puts the project before the branch', () => {
    renderNav({ currentProject: { id: 'p', name: 'Alpha' } });
    const project = screen.getByText('Alpha');
    const branch = screen.getByText('Local');
    // eslint-disable-next-line no-bitwise
    expect(project.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the branch menu for its actions, even with one branch', () => {
    const onClick = jest.fn();
    renderNav({
      branchActions: [
        { label: 'New branch…', detail: 'From this one', onClick, testId: 'branch-action' },
        { label: 'Linked repo', href: 'https://example.com/repo', testId: 'repo-link' },
      ],
    });
    fireEvent.click(screen.getByText('Local'));
    expect(screen.getByRole('link', { name: 'Linked repo' })).toHaveAttribute(
      'href',
      'https://example.com/repo'
    );
    fireEvent.click(screen.getByTestId('branch-action'));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('branch-action')).not.toBeInTheDocument();
  });

  it('defaults to the single Local branch (the viewer has no real branches)', () => {
    renderNav();
    expect(screen.getByText('Local')).toBeInTheDocument();
  });

  // ux-audit.md "Top-left 'Project' pill appears to do nothing" (the same
  // finding covers the adjacent Branch segment) — a non-opening branch pill
  // now explains itself via a title tooltip.
  it('a non-opening (single, no onAllBranches) branch pill explains itself via a title tooltip', () => {
    renderNav();
    expect(screen.getByRole('button', { name: 'Local' })).toHaveAttribute(
      'title',
      expect.stringContaining('only environment')
    );
  });

  it('a branch pill that DOES open (multiple branches) carries no such tooltip', () => {
    const branches = [
      { id: 'local', name: 'Local', color: '#6b7280', desc: 'serve', isDefault: true, flag: 'Default' },
      { id: 'prod', name: 'Prod', color: '#16a34a', desc: 'production' },
    ];
    renderNav({ modes: [], branches, currentBranch: branches[0] });
    expect(screen.getByRole('button', { name: 'Local' })).not.toHaveAttribute('title');
  });

  it('shows Commit but not Deploy when there are uncommitted changes', () => {
    renderNav({ hasUncommittedChanges: true });
    expect(screen.getByTitle('Commit changes')).toBeInTheDocument();
    expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();
  });

  it('shows Deploy but not Commit when the project is clean', () => {
    renderNav({ hasUncommittedChanges: false });
    expect(screen.getByTitle('Deploy')).toBeInTheDocument();
    expect(screen.queryByTitle('Commit changes')).not.toBeInTheDocument();
  });

  it('shows neither when clean and showDeploy is false (cloud)', () => {
    renderNav({ hasUncommittedChanges: false, showDeploy: false });
    expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Commit changes')).not.toBeInTheDocument();
  });

  it('shows Commit but not Deploy when dirty and showDeploy is false (cloud)', () => {
    renderNav({ hasUncommittedChanges: true, showDeploy: false });
    expect(screen.getByTitle('Commit changes')).toBeInTheDocument();
    expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();
  });

  it('is a plain Commit button when the host offers no discard', () => {
    renderNav({ hasUncommittedChanges: true });
    expect(screen.getByTitle('Commit changes')).toBeInTheDocument();
    expect(screen.queryByLabelText('Commit options')).not.toBeInTheDocument();
  });

  it('hangs Discard off Commit when onDiscardAll is given', () => {
    const onDiscardAll = jest.fn();
    const onCommitClick = jest.fn();
    renderNav({ hasUncommittedChanges: true, commitCount: 3, onCommitClick, onDiscardAll });

    // The menu is closed until asked for — discard must not be a stray click
    // away from the button you press constantly.
    expect(screen.queryByText('Discard all changes')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Commit options'));
    fireEvent.click(screen.getByText('Discard all changes'));

    expect(onDiscardAll).toHaveBeenCalledTimes(1);
    // Opening the menu is not committing. The two halves share a pill, not a
    // click target.
    expect(onCommitClick).not.toHaveBeenCalled();
  });

  it('the caret does not swallow the Commit half', () => {
    const onCommitClick = jest.fn();
    renderNav({ hasUncommittedChanges: true, onCommitClick, onDiscardAll: jest.fn() });

    fireEvent.click(screen.getByTitle('Commit changes'));

    expect(onCommitClick).toHaveBeenCalledTimes(1);
  });

  it('names the count in the discard row, so it says what it will drop', () => {
    renderNav({ hasUncommittedChanges: true, commitCount: 4, onDiscardAll: jest.fn() });
    fireEvent.click(screen.getByLabelText('Commit options'));
    expect(screen.getByText(/Drop all 4 uncommitted changes/)).toBeInTheDocument();
  });

  it('renderAction replaces the built-in Commit/Deploy pair', () => {
    // Core folds Commit together with Discard into one split control, which it
    // can only do by owning the whole node.
    renderNav({
      hasUncommittedChanges: true,
      renderAction: <button>Commit and more</button>,
    });
    expect(screen.getByRole('button', { name: 'Commit and more' })).toBeInTheDocument();
    expect(screen.queryByTitle('Commit changes')).not.toBeInTheDocument();
  });

  it('renderAction also replaces Deploy on a clean project', () => {
    renderNav({ hasUncommittedChanges: false, renderAction: <button>Mine</button> });
    expect(screen.getByRole('button', { name: 'Mine' })).toBeInTheDocument();
    expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();
  });

  it('renderAction={null} means no action at all, not "fall back"', () => {
    // Hence the undefined check: null is a deliberate choice, and treating it
    // as absent would put Commit back on a host that asked for nothing.
    renderNav({ hasUncommittedChanges: true, renderAction: null });
    expect(screen.queryByTitle('Commit changes')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();
  });

  it('badges the Commit button with the pending-change count', () => {
    renderNav({ hasUncommittedChanges: true, commitCount: 3 });
    expect(screen.getByTitle('Commit changes')).toHaveTextContent(/Commit\s*3/);
  });

  it('omits the count badge when there are zero pending changes', () => {
    // (defensive — Commit only renders when dirty, but a 0 count must not badge)
    renderNav({ hasUncommittedChanges: true, commitCount: 0 });
    expect(screen.getByTitle('Commit changes')).toHaveTextContent('Commit');
    expect(screen.getByTitle('Commit changes')).not.toHaveTextContent('0');
  });

  it('hides version history when no versions are provided (local)', () => {
    renderNav();
    expect(screen.queryByText(/PROJECT HISTORY/i)).not.toBeInTheDocument();
  });

  it('version pill is absent for a single version, a dropdown for many', () => {
    const proj = { currentProject: { id: 'p', name: 'p' } };
    const { unmount } = renderNav({
      ...proj,
      versions: [{ id: 'v1', ts: '6/5/2026, 8:00 AM', live: true }],
      currentVersion: { id: 'v1', ts: '6/5/2026, 8:00 AM', live: true },
    });
    expect(screen.queryByText('6/5/2026, 8:00 AM')).not.toBeInTheDocument();
    unmount();

    // multiple versions → clicking opens the history dropdown
    renderNav({
      ...proj,
      versions: [
        { id: 'v1', ts: 'today', live: true },
        { id: 'v2', ts: 'earlier', live: false },
      ],
      currentVersion: { id: 'v1', ts: 'today', live: true },
    });
    fireEvent.click(screen.getByText('today'));
    expect(screen.getByText(/PROJECT HISTORY/i)).toBeInTheDocument();
  });

  it('names the version by number, and dates it in the menu', () => {
    const versions = [
      { id: 'v2', number: 2, ts: 'today', live: true },
      { id: 'v1', number: 1, ts: 'yesterday', live: false },
    ];
    renderNav({ versions, currentVersion: versions[0] });
    fireEvent.click(screen.getByRole('button', { name: 'Version 2' }));
    expect(screen.getByText('Version 1 · yesterday')).toBeInTheDocument();
  });

  it('keeps the pill for an old version, even alone', () => {
    const old = { id: 'v1', number: 1, ts: 'yesterday', live: false };
    renderNav({ versions: [old], currentVersion: old });
    expect(screen.getByRole('button', { name: 'Version 1' })).toBeInTheDocument();
  });

  describe('versions the plan does not include (VIS-1397)', () => {
    const proj = { currentProject: { id: 'p', name: 'p' } };
    const one = [{ id: 'v1', ts: 'today', live: true }];

    it('opens the menu even on a single version, to say the others exist', () => {
      // Without this the pill is a plain label and there is nowhere to put the
      // upsell — which is exactly how it shipped the first time.
      const onUpgrade = jest.fn();
      renderNav({
        ...proj,
        versions: one,
        currentVersion: one[0],
        withheldVersions: 11,
        onUpgrade,
      });

      fireEvent.click(screen.getByText('today'));

      expect(screen.getByTestId('version-menu-upgrade')).toHaveTextContent(
        '11 earlier versions'
      );
    });

    it('says one version in the singular', () => {
      renderNav({
        ...proj,
        versions: one,
        currentVersion: one[0],
        withheldVersions: 1,
        onUpgrade: jest.fn(),
      });

      fireEvent.click(screen.getByText('today'));

      expect(screen.getByTestId('version-menu-upgrade')).toHaveTextContent(
        '1 earlier version'
      );
    });

    it('calls back and closes when the locked row is picked', () => {
      const onUpgrade = jest.fn();
      renderNav({
        ...proj,
        versions: one,
        currentVersion: one[0],
        withheldVersions: 3,
        onUpgrade,
      });
      fireEvent.click(screen.getByText('today'));

      fireEvent.click(screen.getByTestId('version-menu-upgrade'));

      expect(onUpgrade).toHaveBeenCalled();
      expect(screen.queryByText(/PROJECT HISTORY/i)).not.toBeInTheDocument();
    });

    it('a count with nowhere to send anyone shows no pill', () => {
      // Both props or neither: a host that knows versions are withheld but has
      // no upgrade route would otherwise render a dead pill.
      renderNav({ ...proj, versions: one, currentVersion: one[0], withheldVersions: 4 });

      expect(screen.queryByText('today')).not.toBeInTheDocument();
    });

    it('one version with nothing withheld shows no pill', () => {
      renderNav({ ...proj, versions: one, currentVersion: one[0] });

      expect(screen.queryByText('today')).not.toBeInTheDocument();
    });
  });

  it('account variant (no modes, no branches) shows neither modes nor a capsule', () => {
    renderNav({ modes: [], branches: [] });
    expect(screen.queryByTestId('mode-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('top-nav-agent')).not.toBeInTheDocument();
    expect(screen.queryByText('Local')).not.toBeInTheDocument();
  });

  it('branch variant (a branch, no modes) shows the branch pill but no modes', () => {
    const branches = [{ id: 'prod', name: 'Production', color: '#16a34a', isDefault: true }];
    renderNav({ modes: [], branches, currentBranch: branches[0], onAllBranches: () => {} });
    expect(screen.getByText('Production')).toBeInTheDocument();
    expect(screen.queryByTestId('mode-switch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('top-nav-agent')).not.toBeInTheDocument();
  });

  it('branch dropdown always shows the search and lists DEFAULT before STARRED', () => {
    const branches = [
      { id: 'prod', name: 'Production', color: '#16a34a', desc: 'live', starred: true },
      { id: 'local', name: 'Local', color: '#6b7280', desc: 'serve', isDefault: true, flag: 'Default' },
    ];
    renderNav({
      branches,
      currentBranch: branches[1],
      projects: [{ id: 'p', name: 'p' }],
      currentProject: { id: 'p', name: 'p' },
    });

    // Open the branch segment (shows the current branch "Local").
    fireEvent.click(screen.getByText('Local'));

    expect(screen.getByPlaceholderText('Find a branch…')).toBeInTheDocument();
    const def = screen.getByText('DEFAULT');
    const starred = screen.getByText('STARRED');
    // DEFAULT must come before STARRED in the DOM.
    // eslint-disable-next-line no-bitwise
    expect(def.compareDocumentPosition(starred) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists the default branch once, even when it is starred', () => {
    // Starring the default is the ordinary thing to do, and it was then
    // rendered under both DEFAULT and STARRED.
    const branches = [
      {
        id: 'main',
        name: 'main',
        color: '#16a34a',
        isDefault: true,
        starred: true,
        flag: 'Default',
      },
      { id: 'feature', name: 'feature', color: '#6b7280', starred: true },
    ];
    renderNav({
      branches,
      currentBranch: branches[0],
      projects: [{ id: 'p', name: 'p' }],
      currentProject: { id: 'p', name: 'p' },
    });

    fireEvent.click(screen.getAllByText('main')[0]);

    // Two: the top bar's own button, and one row in the menu. It was three,
    // with the default rendered under DEFAULT and again under STARRED.
    expect(screen.getAllByText('main')).toHaveLength(2);
    expect(screen.getByText('feature')).toBeInTheDocument();
  });

  describe('branches holding the same project', () => {
    // These were reachable only by typing into the search box, so the one
    // switch someone actually wants — "show me this project over there" — was
    // the one the menu did not offer.
    const branches = [
      { id: 'local', name: 'Local', isDefault: true },
      { id: 'new-branch', name: 'new-branch', hasProject: true },
      { id: 'other', name: 'other' },
    ];
    const openBranchMenu = () => {
      renderNav({
        branches,
        currentBranch: branches[0],
        projects: [{ id: 'p', name: 'p' }],
        currentProject: { id: 'p', name: 'p' },
      });
      fireEvent.click(screen.getByText('Local'));
    };

    it('lists them under their own heading', () => {
      openBranchMenu();

      expect(screen.getByText('THIS PROJECT')).toBeInTheDocument();
      expect(screen.getByText('new-branch')).toBeInTheDocument();
    });

    it('leaves branches without the project to the search box', () => {
      openBranchMenu();

      expect(screen.queryByText('other')).not.toBeInTheDocument();
    });

    it('comes after DEFAULT, which is still where you are', () => {
      openBranchMenu();

      const def = screen.getByText('DEFAULT');
      const section = screen.getByText('THIS PROJECT');
      // eslint-disable-next-line no-bitwise
      expect(def.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('does not repeat a branch already shown as default or starred', () => {
      renderNav({
        branches: [{ id: 'local', name: 'Local', isDefault: true, hasProject: true }],
        currentBranch: { id: 'local', name: 'Local' },
        projects: [{ id: 'p', name: 'p' }],
        currentProject: { id: 'p', name: 'p' },
      });
      fireEvent.click(screen.getByText('Local'));

      expect(screen.queryByText('THIS PROJECT')).not.toBeInTheDocument();
    });

    it('renders nothing extra when the host sets no flag', () => {
      renderNav({
        branches: [{ id: 'local', name: 'Local', isDefault: true }, { id: 'other', name: 'other' }],
        currentBranch: { id: 'local', name: 'Local' },
        projects: [{ id: 'p', name: 'p' }],
        currentProject: { id: 'p', name: 'p' },
      });
      fireEvent.click(screen.getByText('Local'));

      expect(screen.queryByText('THIS PROJECT')).not.toBeInTheDocument();
    });
  });

  describe('user menu (cloud)', () => {
    // The avatar trigger shows the user's initial; click it to open the menu.
    const openMenu = props => {
      renderNav({ modes: [], branches: [], user: { name: 'Zoe', email: 'zoe@x.io' }, ...props });
      fireEvent.click(screen.getByText('Z'));
    };

    it('renders userMenuItems and invokes their onClick', () => {
      const onProfile = jest.fn();
      openMenu({
        userMenuItems: [
          { label: 'Profile', onClick: onProfile },
          { label: 'Account', onClick: () => {} },
        ],
      });
      expect(screen.getByText('Profile')).toBeInTheDocument();
      expect(screen.getByText('Account')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Profile'));
      expect(onProfile).toHaveBeenCalledTimes(1);
    });

    it('always offers Sign out and calls onSignOut', () => {
      const onSignOut = jest.fn();
      openMenu({ onSignOut, userMenuItems: [] });
      fireEvent.click(screen.getByText('Sign out'));
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });

    it('shows no menu items beyond Sign out when none are provided', () => {
      // The old dead "Account"/"Organization" placeholders are gone.
      openMenu({});
      expect(screen.getByText('Sign out')).toBeInTheDocument();
      expect(screen.queryByText('Organization')).not.toBeInTheDocument();
      expect(screen.queryByText('Account')).not.toBeInTheDocument();
    });

    it('gives menu rows hover feedback (background tint on mouse enter/leave)', () => {
      openMenu({ userMenuItems: [{ label: 'Profile', onClick: () => {} }] });
      const row = screen.getByText('Profile');
      fireEvent.mouseEnter(row);
      expect(row.style.background).toBe('rgb(243, 244, 246)');
      fireEvent.mouseLeave(row);
      expect(row.style.background).toBe('transparent');
    });
  });

  describe('user menu (local, signed out)', () => {
    it('offers docs, community, and issue links when no user is present', () => {
      renderNav();
      fireEvent.click(screen.getByText('U')); // default avatar initial
      expect(screen.getByText('Documentation')).toBeInTheDocument();
      expect(screen.getByText('Join the Community')).toBeInTheDocument();
      expect(screen.getByText('Log an Issue')).toBeInTheDocument();
    });

    // The first item used to be "Log in / Sign up", linking to the register
    // page — wrong both ways round (VIS-1377). To someone already authorized
    // it offers an account they have; to someone who is not, it sends them to
    // a page that cannot authorize THIS machine, leaving them to find
    // `visivo authorize` on their own.
    it('offers to open the account when this serve is authorized', () => {
      renderNav({ authorization: { authorized: true, host: 'https://app.development.visivo.io' } });
      fireEvent.click(screen.getByText('U'));

      expect(screen.getByTestId('top-nav-open-cloud')).toHaveAttribute(
        'href',
        'https://app.development.visivo.io'
      );
      expect(screen.queryByTestId('top-nav-authorize')).not.toBeInTheDocument();
    });

    it('offers to authorize when it is not, and starts the flow here', () => {
      const onAuthorize = jest.fn();
      renderNav({ authorization: { authorized: false, onAuthorize } });
      fireEvent.click(screen.getByText('U'));

      fireEvent.click(screen.getByTestId('top-nav-authorize'));

      expect(onAuthorize).toHaveBeenCalled();
      expect(screen.queryByTestId('top-nav-open-cloud')).not.toBeInTheDocument();
    });

    it('says it is working rather than looking unresponsive', () => {
      renderNav({ authorization: { authorized: false, authorizing: true } });
      fireEvent.click(screen.getByText('U'));

      expect(screen.getByTestId('top-nav-authorize')).toHaveTextContent('Authorizing');
    });

    it('closes the menu when a link is clicked', () => {
      renderNav();
      fireEvent.click(screen.getByText('U'));
      fireEvent.click(screen.getByText('Documentation'));
      expect(screen.queryByText('Documentation')).not.toBeInTheDocument();
    });
  });

  describe('branch menu interactions', () => {
    const branches = [
      { id: 'prod', name: 'Production', color: '#16a34a', desc: 'live', kind: 'Cloud', starred: true },
      { id: 'local', name: 'Local', color: '#6b7280', desc: 'serve', isDefault: true, flag: 'Default' },
    ];
    const openBranchMenu = (props = {}) => {
      renderNav({
        branches,
        currentBranch: branches[1],
        projects: [{ id: 'p', name: 'p' }],
        currentProject: { id: 'p', name: 'p' },
        ...props,
      });
      fireEvent.click(screen.getByText('Local'));
    };

    it('picks a branch: fires onBranchChange and closes the menu', () => {
      const onBranchChange = jest.fn();
      openBranchMenu({ onBranchChange });
      fireEvent.click(screen.getByText('Production'));
      expect(onBranchChange).toHaveBeenCalledWith(branches[0]);
      expect(screen.queryByText('Switch branch')).not.toBeInTheDocument();
    });

    it('filters branches by search text (name, kind, and desc all match)', () => {
      openBranchMenu();
      const input = screen.getByPlaceholderText('Find a branch…');
      fireEvent.change(input, { target: { value: 'cloud' } });
      // Sections collapse into results while searching.
      expect(screen.queryByText('DEFAULT')).not.toBeInTheDocument();
      expect(screen.getByText('Production')).toBeInTheDocument();
      expect(screen.queryByText('serve')).not.toBeInTheDocument();
    });

    it('shows a friendly empty state when no branch matches', () => {
      openBranchMenu();
      fireEvent.change(screen.getByPlaceholderText('Find a branch…'), {
        target: { value: 'zzz-nope' },
      });
      expect(screen.getByText(/No branch matches/)).toBeInTheDocument();
    });

    it('clears the search via the inline ✕ affordance', () => {
      openBranchMenu();
      const input = screen.getByPlaceholderText('Find a branch…');
      fireEvent.change(input, { target: { value: 'prod' } });
      // The clear icon is the second svg inside the search box (after the loupe).
      // eslint-disable-next-line testing-library/no-node-access
      const clearIcon = input.parentElement.querySelectorAll('svg')[1];
      fireEvent.click(clearIcon);
      expect(input).toHaveValue('');
      expect(screen.getByText('DEFAULT')).toBeInTheDocument();
    });

    it('offers "View all branches" when onAllBranches is provided and invokes it', () => {
      const onAllBranches = jest.fn();
      openBranchMenu({ onAllBranches });
      fireEvent.click(screen.getByText('View all branches'));
      expect(onAllBranches).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Switch branch')).not.toBeInTheDocument();
    });

    it('counts the branches in the menu header', () => {
      openBranchMenu();
      expect(screen.getByText('2 branches')).toBeInTheDocument();
    });
  });

  describe('project menu', () => {
    const projects = [
      { id: 'a', name: 'Alpha', objs: 5 },
      { id: 'b', name: 'Beta' },
    ];

    it('opens the project list and fires onProjectChange for a pick', () => {
      const onProjectChange = jest.fn();
      renderNav({ projects, currentProject: projects[0], onProjectChange });
      fireEvent.click(screen.getByText('Alpha'));
      expect(screen.getByLabelText('Find a project')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument(); // objs count
      fireEvent.click(screen.getByText('Beta'));
      expect(onProjectChange).toHaveBeenCalledWith(projects[1]);
      expect(screen.queryByLabelText('Find a project')).not.toBeInTheDocument();
    });

    it('filters projects by name', () => {
      renderNav({ projects, currentProject: projects[0] });
      fireEvent.click(screen.getByText('Alpha'));
      const search = screen.getByLabelText('Find a project');
      fireEvent.change(search, { target: { value: 'bet' } });
      expect(screen.getByText('Beta')).toBeInTheDocument();
      expect(screen.getAllByText('Alpha')).toHaveLength(1); // the bar's own segment
      fireEvent.change(search, { target: { value: 'zzz' } });
      expect(screen.getByText(/No project matches/)).toBeInTheDocument();
    });

    it('renders a plain (non-dropdown) project segment for a single project', () => {
      renderNav({ projects: [projects[0]], currentProject: projects[0] });
      fireEvent.click(screen.getByText('Alpha'));
      expect(screen.queryByLabelText('Find a project')).not.toBeInTheDocument();
    });

    // ux-audit.md "Top-left 'Project' pill appears to do nothing" — a
    // non-interactive pill (nothing to switch to) now explains itself via a
    // tooltip instead of silently doing nothing on click.
    it('a single project pill explains itself via a title tooltip rather than doing nothing', () => {
      renderNav({ projects: [projects[0]], currentProject: projects[0] });
      expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute(
        'title',
        expect.stringContaining('only project')
      );
    });

    it('a multi-project pill carries no such tooltip (it really does open a menu)', () => {
      renderNav({ projects, currentProject: projects[0] });
      expect(screen.getByRole('button', { name: 'Alpha' })).not.toHaveAttribute('title');
    });
  });

  describe('version history (cloud)', () => {
    const versions = [
      { id: 'v1', ts: 'today', live: true },
      { id: 'v2', ts: 'yesterday', live: false, msg: 'fix charts', who: 'ana' },
    ];

    it('picking an older version fires onVersionChange with that version', () => {
      const onVersionChange = jest.fn();
      renderNav({
        currentProject: { id: 'p', name: 'p' },
        versions,
        currentVersion: versions[0],
        onVersionChange,
      });
      fireEvent.click(screen.getByText('today'));
      expect(screen.getByText('fix charts · ana')).toBeInTheDocument();
      fireEvent.click(screen.getByText('yesterday'));
      expect(onVersionChange).toHaveBeenCalledWith(versions[1]);
    });

    it('shows the read-only history banner and returns to live via its button', () => {
      const onVersionChange = jest.fn();
      renderNav({
        currentProject: { id: 'p', name: 'p' },
        versions,
        currentVersion: versions[1],
        onVersionChange,
      });
      expect(screen.getByText('Viewing history')).toBeInTheDocument();
      expect(screen.getByText(/deployed yesterday by ana/)).toBeInTheDocument();
      fireEvent.click(screen.getByText('Back to live'));
      expect(onVersionChange).toHaveBeenCalledWith(versions[0]);
    });
  });

  describe('commit / deploy buttons', () => {
    it('fires onCommitClick when dirty and onDeployClick when clean', () => {
      const onCommitClick = jest.fn();
      const onDeployClick = jest.fn();
      const { rerender } = renderNav({ hasUncommittedChanges: true, onCommitClick, onDeployClick });
      fireEvent.click(screen.getByTitle('Commit changes'));
      expect(onCommitClick).toHaveBeenCalledTimes(1);
      expect(screen.queryByTitle('Deploy')).not.toBeInTheDocument();

      rerender(
        <MemoryRouter initialEntries={['/workspace']} future={futureFlags}>
          <TopNav
            hasUncommittedChanges={false}
            onCommitClick={onCommitClick}
            onDeployClick={onDeployClick}
          />
        </MemoryRouter>
      );
      fireEvent.click(screen.getByTitle('Deploy'));
      expect(onDeployClick).toHaveBeenCalledTimes(1);
      expect(screen.queryByTitle('Commit changes')).not.toBeInTheDocument();
    });

    it('darkens on hover and restores on leave', () => {
      const { unmount } = renderNav({ hasUncommittedChanges: true });
      const commit = screen.getByTitle('Commit changes');
      fireEvent.mouseEnter(commit);
      expect(commit.style.background).toBe('rgb(21, 128, 61)');
      fireEvent.mouseLeave(commit);
      expect(commit.style.background).toBe('rgb(22, 163, 74)');
      unmount();

      renderNav({ hasUncommittedChanges: false });
      const deploy = screen.getByTitle('Deploy');
      fireEvent.mouseEnter(deploy);
      expect(deploy.style.background).toBe('rgb(90, 47, 70)');
      fireEvent.mouseLeave(deploy);
      expect(deploy.style.background).toBe('rgb(113, 59, 87)');
    });
  });

  describe('narrow (mobile) layout', () => {
    beforeEach(() => {
      useMediaQuery.mockImplementation(() => true);
    });

    it('is for viewing: the way back to View, the agent icon, and the capsule', () => {
      renderNav();
      expect(screen.getByRole('link', { name: 'View' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Agent' })).not.toHaveTextContent('Agent');
      expect(screen.getByRole('button', { name: 'Project' })).toHaveAttribute(
        'title',
        'Project on Local'
      );
    });

    it('shrinks the pill to an icon beside View, and still names the project', () => {
      renderNav({}, ['/workspace']);
      const pill = screen.getByRole('button', { name: 'Project' });
      expect(pill).toHaveAttribute('title', 'Project on Local');
      expect(pill).not.toHaveTextContent('Project');
    });

    it('holds projects and branches in one pill', () => {
      const branches = [
        { id: 'main', name: 'main', isDefault: true },
        { id: 'feat', name: 'feat', hasProject: true },
      ];
      const projects = [
        { id: 'a', name: 'Alpha' },
        { id: 'b', name: 'Beta' },
      ];
      const onBranchChange = jest.fn();
      const onProjectChange = jest.fn();
      renderNav({
        branches,
        currentBranch: branches[0],
        onBranchChange,
        projects,
        currentProject: projects[0],
        onProjectChange,
      });
      fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
      fireEvent.click(screen.getByText('Beta'));
      expect(onProjectChange).toHaveBeenCalledWith(projects[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
      fireEvent.click(screen.getByText('feat'));
      expect(onBranchChange).toHaveBeenCalledWith(branches[1]);
    });

    it('needs no mode control once you are in View', () => {
      renderNav({}, ['/project']);
      expect(screen.queryByTestId('mode-switch')).not.toBeInTheDocument();
    });

    it('compacts Commit and Deploy to icon-only buttons', () => {
      const { unmount } = renderNav({ hasUncommittedChanges: true, commitCount: 2 });
      const commit = screen.getByTitle('Commit changes');
      expect(commit).not.toHaveTextContent('Commit');
      expect(commit).toHaveTextContent('2'); // count badge survives compaction
      unmount();

      renderNav({ hasUncommittedChanges: false });
      expect(screen.getByTitle('Deploy')).not.toHaveTextContent('Deploy');
    });

    it('compacts the version pill to the date part before the comma', () => {
      renderNav({
        currentProject: { id: 'p', name: 'p' },
        versions: [
          { id: 'v1', ts: '6/5/2026, 8:00 AM', live: true },
          { id: 'v0', ts: '6/4/2026, 8:00 AM', live: false },
        ],
        currentVersion: { id: 'v1', ts: '6/5/2026, 8:00 AM', live: true },
      });
      expect(screen.getByText('6/5/2026')).toBeInTheDocument();
      expect(screen.queryByText('6/5/2026, 8:00 AM')).not.toBeInTheDocument();
    });
  });

  describe('browser page translation', () => {
    const translateTextNodes = root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes
        .filter(node => node.nodeValue.trim())
        .forEach(node => {
          const font = document.createElement('font');
          node.replaceWith(font);
          font.appendChild(node);
        });
    };

    const nav = (props = {}) => (
      <MemoryRouter initialEntries={['/workspace']} future={futureFlags}>
        <TopNav {...props} />
      </MemoryRouter>
    );

    it('switches mode after a translator wraps the text nodes', () => {
      const { rerender, container } = render(nav({ activeMode: 'edit' }));
      translateTextNodes(container);

      expect(() => rerender(nav({ activeMode: 'view' }))).not.toThrow();

      expect(screen.getByTestId('mode-view')).toHaveAttribute('aria-current', 'page');
      expect(screen.getByTestId('mode-edit')).not.toHaveAttribute('aria-current');
    });

    it('drops the Agent label on a narrow window after a translator wraps it', () => {
      const { rerender, container } = render(nav({ showDeploy: false }));
      translateTextNodes(container);
      useMediaQuery.mockImplementation(() => true);

      expect(() => rerender(nav({ showDeploy: false }))).not.toThrow();

      expect(screen.getByTestId('top-nav-agent')).toHaveTextContent('');
    });
  });
});
