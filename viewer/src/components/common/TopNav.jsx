import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import logo from '../../images/logo.png';
import Dropdown from './Dropdown';
import { projectModes } from './projectModes';
import { PiSparkle } from 'react-icons/pi';
import { FiChevronDown, FiFolder, FiCheck, FiX, FiSearch, FiClock, FiLogOut, FiLayers, FiArrowRight, FiTrash2, FiLock } from 'react-icons/fi';
import { FaStar, FaRocket } from 'react-icons/fa';
import { VscGitCommit } from 'react-icons/vsc';
import { SiGithub } from 'react-icons/si';
import { MdMenuBook } from 'react-icons/md';
import { useMediaQuery, useTheme } from '@mui/material';

// ---- design tokens (verbatim from the "Tabs In Core" handoff) ----
const DARK = '#191D33';
const LT = '#cbd0dc';
const HAIR = 'rgba(255,255,255,.14)';
const SUCCESS = '#16a34a';
const PRIMARY = '#713B57';

// visivo serve has no real branches — it is always the single "Local" branch.
const LOCAL_STAGE = {
  id: 'local',
  name: 'Local',
  color: '#6b7280',
  desc: 'Your machine · visivo serve',
  kind: 'CLI',
  flag: 'Default',
  isDefault: true,
};

// `onbTarget` is the onboarding coach's `data-onb-target` anchor
// (`onboardingManifest.js`'s `view_project` item).
const localModes = ({ viewTo, editTo }) => [
  { id: 'view', label: 'View', to: viewTo, onbTarget: 'top-nav-project' },
  { id: 'edit', label: 'Edit', to: editTo },
];

const LOCAL_AGENT = { to: '/agent' };

/* ---------------------------------------------------------------- menu row */
function Row({ children, active, onClick, style, ...rest }) {
  const [hover, setHover] = React.useState(false);
  return (
    <div
      {...rest}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '9px 12px',
        cursor: 'pointer',
        fontSize: 13,
        color: '#111827',
        background: active ? '#e2d7dd' : hover ? '#f3f4f6' : 'transparent',
        transition: 'background .12s',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

const BranchDot = ({ color, size = 9 }) => (
  <span style={{ width: size, height: size, borderRadius: 99, background: color, flexShrink: 0, display: 'inline-block' }} />
);

const MenuLabel = ({ children }) => (
  <div style={{ padding: '8px 12px 3px', fontSize: 10, fontWeight: 700, letterSpacing: '.07em', color: '#9ca3af' }}>
    {children}
  </div>
);

/* -------------------------------------------------- STAGE dropdown (cloud) */
function BranchRow({ s, active, onPick }) {
  return (
    <Row active={active} onClick={onPick} style={{ borderRadius: 6 }}>
      <BranchDot color={s.color} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{ fontWeight: 600 }}>{s.name}</span>
          {s.flag && (
            <span style={{ fontSize: 9.5, fontWeight: 700, color: '#5a2f45', background: '#e2d7dd', padding: '1px 6px', borderRadius: 99 }}>
              {s.flag}
            </span>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.desc}</div>
      </div>
      {s.starred && <FaStar size={13} color="#f5c842" />}
      {active && <FiCheck size={15} color="#5a2f45" />}
    </Row>
  );
}

function BranchAction({ action, close }) {
  const { label, detail, icon: Icon, href, onClick, testId } = action;
  const body = (
    <>
      {Icon && <Icon size={15} color="#5a2f45" style={{ flexShrink: 0 }} />}
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', color: '#5a2f45', fontWeight: 500 }}>{label}</span>
        {detail && (
          <span style={{ display: 'block', fontSize: 11.5, color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {detail}
          </span>
        )}
      </span>
    </>
  );
  const style = {
    display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '10px 13px', textAlign: 'left',
    background: 'transparent', border: 'none', borderTop: '1px solid #f3f4f6', cursor: 'pointer',
    fontSize: 12.5, textDecoration: 'none',
  };
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" onClick={close} data-testid={testId} style={style}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={() => { onClick(); close(); }} data-testid={testId} style={style}>
      {body}
    </button>
  );
}

function BranchMenu({ branches, currentBranch, onPick, onAllBranches, actions = [], close }) {
  const [q, setQ] = React.useState('');
  const def = branches.filter(s => s.isDefault);
  // The default has its own section, and starring it is the ordinary thing to
  // do — without this it is listed twice.
  const starred = branches.filter(s => s.starred && !s.isDefault);
  // Branches the project you are looking at also lives on. Without a section of
  // their own they were reachable only by typing into the search box, so the
  // one switch someone actually wants — "show me this project over there" —
  // was the one the menu did not offer. The host sets `hasProject`; absent it,
  // nothing extra renders.
  const withProject = branches.filter(s => s.hasProject && !s.isDefault && !s.starred);
  const results = q
    ? branches.filter(s => `${s.name} ${s.kind || ''} ${s.desc || ''}`.toLowerCase().includes(q.toLowerCase()))
    : null;
  const pick = s => () => {
    onPick(s);
    close();
  };
  return (
    <div>
      <div style={{ padding: '11px 13px 9px', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', borderBottom: '1px solid #f3f4f6' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: '#111827' }}>Switch branch</span>
        <span style={{ fontSize: 11.5, color: '#9ca3af' }}>{branches.length} branch{branches.length === 1 ? '' : 'es'}</span>
      </div>
      {!q && (
        <div style={{ padding: '4px 6px 2px' }}>
          {def.length > 0 && <MenuLabel>DEFAULT</MenuLabel>}
          {def.map(s => <BranchRow key={s.id} s={s} active={s.id === currentBranch.id} onPick={pick(s)} />)}
          {starred.length > 0 && <MenuLabel>STARRED</MenuLabel>}
          {starred.map(s => <BranchRow key={s.id} s={s} active={s.id === currentBranch.id} onPick={pick(s)} />)}
          {withProject.length > 0 && <MenuLabel>THIS PROJECT</MenuLabel>}
          {withProject.map(s => <BranchRow key={s.id} s={s} active={s.id === currentBranch.id} onPick={pick(s)} />)}
        </div>
      )}
      <div style={{ padding: q ? '10px 12px 6px' : '8px 12px 10px', borderTop: q ? 'none' : '1px solid #f3f4f6' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid #d1d5db', borderRadius: 6, padding: '7px 10px' }}>
          <FiSearch size={14} color="#9ca3af" />
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Find a branch…"
            style={{ border: 'none', outline: 'none', fontSize: 13, width: '100%', color: '#111827', background: 'transparent' }}
          />
          {q && <FiX size={14} color="#9ca3af" style={{ cursor: 'pointer' }} onClick={() => setQ('')} />}
        </div>
      </div>
      {q && (
        <div style={{ maxHeight: 232, overflowY: 'auto', padding: '0 6px 6px' }}>
          {results.length
            ? results.map(s => <BranchRow key={s.id} s={s} active={s.id === currentBranch.id} onPick={pick(s)} />)
            : <div style={{ padding: 12, fontSize: 12.5, color: '#9ca3af' }}>No branch matches “{q}”.</div>}
        </div>
      )}
      {actions.map(action => <BranchAction key={action.label} action={action} close={close} />)}
      {onAllBranches && (
        <div
          onClick={() => {
            onAllBranches();
            close();
          }}
          style={{ borderTop: '1px solid #f3f4f6', padding: '10px 13px', display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: 12.5, color: '#5a2f45', fontWeight: 500 }}
        >
          <FiLayers size={15} /> View all branches
          <FiArrowRight size={13} style={{ marginLeft: 'auto' }} />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------ PROJECT dropdown (list) */
function ProjectMenu({ projects, currentProject, onPick, close }) {
  const [q, setQ] = React.useState('');
  const shown = projects.filter(p => (p.name || p.id).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div>
      <div style={{ padding: '10px 12px 6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid #d1d5db', borderRadius: 6, padding: '7px 10px' }}>
          <FiSearch size={14} color="#9ca3af" />
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Find a project…"
            aria-label="Find a project"
            style={{ border: 'none', outline: 'none', fontSize: 13, width: '100%', color: '#111827', background: 'transparent' }}
          />
        </div>
      </div>
      <div style={{ maxHeight: 320, overflowY: 'auto', padding: '0 6px 6px' }}>
        {shown.map(p => (
          <Row
            key={p.id}
            active={p.id === currentProject.id}
            onClick={() => { onPick(p); close(); }}
            style={{ borderRadius: 6 }}
          >
            <FiFolder size={16} color="#6b7280" />
            <span style={{ flex: 1, fontWeight: p.id === currentProject.id ? 600 : 400 }}>{p.name || p.id}</span>
            {p.objs != null && <span style={{ fontSize: 11, color: '#9ca3af' }}>{p.objs}</span>}
            {p.id === currentProject.id && <FiCheck size={15} color="#5a2f45" />}
          </Row>
        ))}
        {shown.length === 0 && (
          <div style={{ padding: 12, fontSize: 12.5, color: '#9ca3af' }}>No project matches “{q.trim()}”.</div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------- VERSION history (cloud) */
function VersionMenu({ versions, currentVersion, onPick, close, withheldVersions = 0, onUpgrade }) {
  return (
    <div>
      <div style={{ padding: '11px 13px 8px', fontSize: 10, fontWeight: 700, letterSpacing: '.07em', color: '#9ca3af', borderBottom: '1px solid #f3f4f6' }}>
        PROJECT HISTORY <span style={{ color: '#9ca3af', fontWeight: 500, letterSpacing: 0 }}>· cloud only</span>
      </div>
      {versions.map(v => (
        <Row key={v.id} active={v.id === currentVersion.id} onClick={() => { onPick(v); close(); }}>
          <span style={{ width: 7, height: 7, borderRadius: 99, background: v.live ? SUCCESS : '#d1d5db', flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12.5 }}>
              {v.number ? `Version ${v.number} · ${v.ts}` : v.ts}
              {v.live && <span style={{ marginLeft: 7, fontSize: 10, fontWeight: 700, color: SUCCESS }}>LIVE</span>}
            </div>
            {(v.msg || v.who) && <div style={{ fontSize: 11.5, color: '#6b7280' }}>{[v.msg, v.who].filter(Boolean).join(' · ')}</div>}
          </div>
        </Row>
      ))}
      {/* Versions this plan does not include. A locked row rather than a
          silently shorter list: the point of a history menu is to say what
          history exists, and "3 versions" with one row in it is a worse answer
          than one row plus what is behind the gate. */}
      {withheldVersions > 0 && onUpgrade && (
        <Row
          onClick={() => {
            onUpgrade();
            close();
          }}
          style={{ borderTop: '1px solid #f3f4f6' }}
          data-testid="version-menu-upgrade"
        >
          <FiLock size={13} color="#9ca3af" style={{ flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12.5, color: '#6b7280' }}>
              {withheldVersions} earlier {withheldVersions === 1 ? 'version' : 'versions'}
            </div>
            <div style={{ fontSize: 11.5, color: '#9ca3af' }}>Upgrade to see them</div>
          </div>
          <FiArrowRight size={13} color="#9ca3af" />
        </Row>
      )}
    </div>
  );
}

/* --------------------------------- the capsule: project + branch segments */
function Capsule({ branches, currentBranch, onBranchChange, onAllBranches, branchActions, projects, currentProject, onProjectChange, narrow, showProject, phone, tight }) {
  // Defensive: the bar only mounts the capsule when a branch exists, but never
  // crash if rendered without one (account bar / a stale vendored copy).
  if (!currentBranch) return null;
  // The branch segment opens a menu to switch branches or jump to "All branches";
  // with a single branch and no onAllBranches (local) it's a plain label.
  const branchOpens = branches.length > 1 || Boolean(onAllBranches) || branchActions.length > 0;
  const multiProject = projects.length > 1;
  const branchBtn = (
    <button
      // ux-audit.md "Top-left 'Project' pill appears to do nothing" (the
      // same finding covers this Branch segment — clicking either non-
      // interactive pill gave no feedback at all): a plain-label pill (no
      // dropdown to open) now explains itself on hover instead of looking
      // like a dead button.
      title={branchOpens ? undefined : `${currentBranch.name} — the only environment available here`}
      style={{
        display: 'flex', alignItems: 'center', gap: 7, background: currentBranch.color, color: '#fff',
        border: 'none', cursor: branchOpens ? 'pointer' : 'default', padding: '7px 12px', fontSize: 12.5,
        fontWeight: 700, whiteSpace: 'nowrap', borderRadius: showProject ? '0 99px 99px 0' : 99,
      }}
    >
      <span style={{ width: 7, height: 7, borderRadius: 99, background: 'rgba(255,255,255,.92)' }} />
      {currentBranch.name}
      {branchOpens && <FiChevronDown size={13} />}
    </button>
  );
  if (phone && showProject) {
    const opens = multiProject || branchOpens;
    const pill = (
      <button
        title={`${currentProject.name || currentProject.id} on ${currentBranch.name}`}
        aria-label={currentProject.name || currentProject.id}
        style={{
          display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,.06)', color: '#fff',
          border: `1px solid ${HAIR}`, borderRadius: 99, padding: '7px 12px', fontSize: 13, fontWeight: 600,
          cursor: opens ? 'pointer' : 'default',
        }}
      >
        {tight ? (
          <FiFolder size={16} />
        ) : (
          <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {currentProject.name || currentProject.id}
          </span>
        )}
        {opens && <FiChevronDown size={13} color={LT} />}
      </button>
    );
    if (!opens) return pill;
    return (
      <Dropdown align="left" width={300} panelStyle={{ marginTop: 2, maxHeight: '75vh', overflowY: 'auto' }} trigger={pill}>
        {close => (
          <>
            {multiProject && (
              <ProjectMenu projects={projects} currentProject={currentProject} onPick={onProjectChange} close={close} />
            )}
            {branchOpens && (
              <BranchMenu
                branches={branches}
                currentBranch={currentBranch}
                onPick={onBranchChange}
                onAllBranches={onAllBranches}
                actions={branchActions}
                close={close}
              />
            )}
          </>
        )}
      </Dropdown>
    );
  }
  const projectBtn = (
    <button
      title={
        multiProject
          ? undefined
          : `${currentProject.name || currentProject.id} — this is your only project here`
      }
      style={{
        display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(255,255,255,.06)', color: '#fff',
        border: 'none', cursor: multiProject ? 'pointer' : 'default',
        padding: '7px 12px', fontSize: 13.5, fontWeight: 600, overflow: 'hidden',
        borderRadius: '99px 0 0 99px',
      }}
    >
      <FiFolder size={15} color={LT} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentProject.name || currentProject.id}</span>
      {multiProject && <FiChevronDown size={13} color={LT} />}
    </button>
  );
  return (
    <div style={{ display: 'inline-flex', alignItems: 'stretch', borderRadius: 99, border: `1px solid ${HAIR}`, maxWidth: narrow ? 210 : 'none' }}>
      {showProject &&
        (multiProject ? (
          <Dropdown align="left" width={272} panelStyle={{ marginTop: 2 }} trigger={projectBtn}>
            {close => <ProjectMenu projects={projects} currentProject={currentProject} onPick={onProjectChange} close={close} />}
          </Dropdown>
        ) : (
          projectBtn
        ))}
      {branchOpens ? (
        <Dropdown align="left" width={314} panelStyle={{ marginTop: 2 }} trigger={branchBtn}>
          {close => (
            <BranchMenu
              branches={branches}
              currentBranch={currentBranch}
              onPick={onBranchChange}
              onAllBranches={onAllBranches}
              actions={branchActions}
              close={close}
            />
          )}
        </Dropdown>
      ) : branchBtn}
    </div>
  );
}

/* ------------------------------------------------------------ View | Edit */
function ModeSwitch({ modes, activeMode, compact }) {
  return (
    <div
      role="group"
      aria-label="Mode"
      data-testid="mode-switch"
      style={{ display: 'inline-flex', background: 'rgba(255,255,255,.06)', border: `1px solid ${HAIR}`, borderRadius: 99, padding: 3, gap: 2 }}
    >
      {modes.map(({ id, label, to, onClick, disabled, title, onbTarget }) => {
        const on = id === activeMode;
        const shared = {
          title,
          'aria-current': on ? 'page' : undefined,
          'data-testid': `mode-${id}`,
          'data-onb-target': onbTarget,
          style: {
            padding: compact ? '5px 9px' : '5px 14px', borderRadius: 99, border: 'none', textDecoration: 'none',
            background: on ? '#fff' : 'transparent', color: on ? '#432334' : LT,
            fontSize: 13, fontWeight: on ? 600 : 500, whiteSpace: 'nowrap',
            cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1,
            transition: 'background .12s, color .12s',
          },
        };
        return to ? (
          <Link key={id} to={to} {...shared}>{label}</Link>
        ) : (
          <button key={id} type="button" onClick={onClick} disabled={disabled} {...shared}>{label}</button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------- agent button */
function AgentButton({ to, onClick, disabled, title, pressed, current, compact }) {
  const active = current || pressed;
  const shared = {
    title,
    'aria-label': 'Agent',
    'aria-current': current ? 'page' : undefined,
    'data-testid': 'top-nav-agent',
    style: {
      display: 'flex', alignItems: 'center', gap: 7, padding: compact ? '7px 9px' : '6px 12px', borderRadius: 99,
      border: `1px solid ${HAIR}`, textDecoration: 'none', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 500,
      background: active ? '#fff' : 'transparent', color: active ? '#432334' : '#fff',
      cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1,
    },
  };
  const content = (
    <>
      <PiSparkle size={16} aria-hidden="true" /> {!compact && <span>Agent</span>}
    </>
  );
  return to ? (
    <Link to={to} {...shared}>{content}</Link>
  ) : (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed} {...shared}>{content}</button>
  );
}

/* ------------------------------------------------------- version pill */
function VersionPill({
  versions,
  currentVersion,
  onVersionChange,
  compact,
  withheldVersions = 0,
  onUpgrade,
}) {
  const viewing = !currentVersion.live;
  const when = compact ? String(currentVersion.ts).split(',')[0] : currentVersion.ts;
  const label = currentVersion.number ? `Version ${currentVersion.number}` : when;
  const trigger = (
    <button
      title={currentVersion.ts}
      style={{
        display: 'flex', alignItems: 'center', gap: 7, background: viewing ? '#a84738' : 'rgba(255,255,255,.06)',
        border: viewing ? 'none' : `1px solid ${HAIR}`, color: '#fff', fontSize: 12.5, fontWeight: 500,
        padding: '6px 11px', borderRadius: 99, cursor: 'pointer', whiteSpace: 'nowrap',
      }}
    >
      <FiClock size={15} /> {label}
      <FiChevronDown size={13} />
    </button>
  );
  return (
    <Dropdown align="right" width={300} panelStyle={{ marginTop: 2 }} trigger={trigger}>
      {close => (
        <VersionMenu
          versions={versions}
          currentVersion={currentVersion}
          onPick={onVersionChange}
          close={close}
          withheldVersions={withheldVersions}
          onUpgrade={onUpgrade}
        />
      )}
    </Dropdown>
  );
}

/* ------------------------------------------------------- commit / deploy */
function CommitButton({ onClick, compact, count = 0, split = false }) {
  const [h, setH] = React.useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      title="Commit changes"
      // B14 part 1 (Explore 2.0 Phase 2): the onboarding manifest's
      // `connect_cloud`/`deploy` items target `top-nav-deploy` — Commit and
      // Deploy are mutually exclusive by dirty state (only one of these two
      // buttons ever renders, see `action` below), so both carry the same
      // anchor id to cover either state.
      data-onb-target="top-nav-deploy"
      style={{
        display: 'flex', alignItems: 'center', gap: 7, background: h ? '#15803d' : SUCCESS, color: '#fff',
        border: 'none', fontSize: 13, fontWeight: 600, padding: compact ? '7px 9px' : '7px 13px',
        borderRadius: split ? '99px 0 0 99px' : 99, cursor: 'pointer',
      }}
    >
      <VscGitCommit size={16} /> {!compact && 'Commit'}
      {count > 0 && (
        <span
          style={{
            background: 'rgba(255,255,255,.22)', borderRadius: 99, padding: '0 6px',
            fontSize: 11, fontWeight: 700, lineHeight: '17px', fontVariantNumeric: 'tabular-nums',
          }}
        >
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * Commit, with the things you might do *instead* of committing hanging off it.
 *
 * Discard is the other end of the same decision — keep this work or drop it —
 * so it belongs on the same control rather than in a second button competing
 * for the bar's width, or buried in the commit modal where you only arrive
 * once you have already decided to keep the changes. Cloud reaches the same
 * shape through `renderAction`; this is the built-in equivalent.
 *
 * No `onDiscardAll` ⇒ the plain button, unchanged.
 */
function CommitControl({ onClick, compact, count, onDiscardAll }) {
  if (!onDiscardAll) return <CommitButton onClick={onClick} compact={compact} count={count} />;

  const caret = open => (
    <button
      aria-label="Commit options"
      title="Commit options"
      style={{
        display: 'flex', alignItems: 'center', background: open ? '#15803d' : SUCCESS, color: '#fff',
        border: 'none', borderLeft: '1px solid rgba(255,255,255,.28)', padding: '7px 8px',
        borderRadius: '0 99px 99px 0', cursor: 'pointer', alignSelf: 'stretch',
      }}
    >
      <FiChevronDown size={14} />
    </button>
  );

  return (
    <div style={{ display: 'flex', alignItems: 'stretch' }}>
      <CommitButton onClick={onClick} compact={compact} count={count} split />
      <Dropdown align="right" width={264} panelStyle={{ marginTop: 2 }} trigger={caret}>
        {close => (
          <DiscardMenuItem
            count={count}
            onClick={() => {
              close();
              onDiscardAll();
            }}
          />
        )}
      </Dropdown>
    </div>
  );
}

function DiscardMenuItem({ count, onClick }) {
  const [h, setH] = React.useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 10, width: '100%', textAlign: 'left',
        padding: '10px 12px', background: h ? '#fef2f2' : 'transparent', border: 'none',
        cursor: 'pointer', color: '#b91c1c', fontSize: 13, fontFamily: 'inherit',
      }}
    >
      <FiTrash2 size={15} style={{ marginTop: 2, flexShrink: 0 }} />
      <span>
        <span style={{ fontWeight: 600 }}>Discard all changes</span>
        <span style={{ display: 'block', color: '#6b7280', fontSize: 11.5, marginTop: 2 }}>
          {count > 0
            ? `Drop all ${count} uncommitted change${count === 1 ? '' : 's'} and go back to your YAML.`
            : 'Go back to what is in your YAML files.'}
        </span>
      </span>
    </button>
  );
}

function DeployButton({ onClick, compact }) {
  const [h, setH] = React.useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      title="Deploy"
      data-onb-target="top-nav-deploy"
      style={{
        display: 'flex', alignItems: 'center', gap: 7, background: h ? '#5A2F46' : PRIMARY, color: '#fff',
        border: 'none', fontSize: 13, fontWeight: 600, padding: compact ? '7px 9px' : '7px 14px',
        borderRadius: 99, cursor: 'pointer',
      }}
    >
      <FaRocket size={14} /> {!compact && 'Deploy'}
    </button>
  );
}

/* ------------------------------------------------------------ user menu */
/**
 * The first item says what this serve's relationship to cloud actually is
 * (VIS-1377).
 *
 * It used to read "Log in / Sign up" and link to the register page — which is
 * wrong twice over. To someone already authorized it offers an account they
 * have; to someone who is not, it sends them to a web page that cannot
 * authorize THIS machine, leaving them to discover `visivo authorize` on their
 * own. So: authorized, open the account; not, run the device flow from here.
 */
function localMenu(close, { authorized, host, authorizing, onAuthorize }) {
  const linkStyle = { display: 'block', padding: '8px 10px', borderRadius: 6, color: '#374151', textDecoration: 'none' };
  const cloud = host || 'https://app.visivo.io';
  return (
    <div style={{ padding: 6 }}>
      {authorized ? (
        <a
          href={cloud}
          target="_blank"
          rel="noopener noreferrer"
          onClick={close}
          data-testid="top-nav-open-cloud"
          style={linkStyle}
        >
          Open Cloud Account
        </a>
      ) : (
        <Row
          onClick={() => { onAuthorize && onAuthorize(); close(); }}
          style={{ borderRadius: 6 }}
          data-testid="top-nav-authorize"
        >
          {authorizing ? 'Authorizing…' : 'Authorize'}
        </Row>
      )}
      <a href="https://docs.visivo.io" target="_blank" rel="noopener noreferrer" onClick={close} style={{ ...linkStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
        <MdMenuBook size={16} color="#6b7280" /> Documentation
      </a>
      <a
        href="https://github.com/visivo-io/visivo/discussions"
        target="_blank"
        rel="noopener noreferrer"
        onClick={close}
        style={{ ...linkStyle, display: 'flex', alignItems: 'center', gap: 8 }}
      >
        <SiGithub size={15} color="#6b7280" /> Join the Community
      </a>
      <a href="https://github.com/visivo-io/visivo/issues/new/choose" target="_blank" rel="noopener noreferrer" onClick={close} style={linkStyle}>
        Log an Issue
      </a>
    </div>
  );
}

function UserMenu({ user, onSignOut, items = [], authorization = {} }) {
  const initial = user?.name ? user.name[0].toUpperCase() : 'U';
  const trigger = (
    <span style={{ display: 'inline-flex', cursor: 'pointer' }}>
      <div style={{ width: 28, height: 28, borderRadius: 99, background: PRIMARY, color: '#fff', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {initial}
      </div>
    </span>
  );
  return (
    <Dropdown align="right" width={212} panelStyle={{ marginTop: 2 }} trigger={trigger}>
      {close =>
        user ? (
          <div style={{ padding: 6 }}>
            <div style={{ padding: '8px 10px 6px' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>{user.name}</div>
              {user.email && <div style={{ fontSize: 11.5, color: '#6b7280' }}>{user.email}</div>}
            </div>
            {items.map(item => (
              <Row
                key={item.label}
                onClick={() => { item.onClick && item.onClick(); close(); }}
                style={{ borderRadius: 6 }}
              >
                {item.icon ? <item.icon size={15} color="#6b7280" /> : null} {item.label}
              </Row>
            ))}
            <Row onClick={() => { onSignOut && onSignOut(); close(); }} style={{ borderRadius: 6 }}><FiLogOut size={15} color="#6b7280" /> Sign out</Row>
          </div>
        ) : (
          localMenu(close, authorization)
        )
      }
    </Dropdown>
  );
}

/* ============================================================ TopNav bar */
const TopNav = ({
  // View | Edit: `[{id, label, to | onClick, disabled, title, onbTarget}]`. The
  // default is the local viewer's pair. `[]` means there is no project here
  // (account and branch bars). One mode alone draws no control.
  modes,
  activeMode,
  // The Agent button: `{to | onClick, disabled, title, pressed, current}`, or null
  // for no button. `pressed` is the column open, `current` the agent page.
  agent = LOCAL_AGENT,
  // location switchers (cloud passes real lists; local gets a single Local branch)
  branches = [LOCAL_STAGE],
  currentBranch,
  onBranchChange = () => {},
  // Rows at the foot of the branch menu: `[{label, detail, icon, onClick | href, testId}]`.
  branchActions = [],
  projects,
  currentProject,
  onProjectChange = () => {},
  // cloud-only version history
  versions,
  currentVersion,
  onVersionChange = () => {},
  // cloud-only: versions this plan does not include, and where to go about it.
  // Both or neither — a count with nowhere to send someone is just a number.
  withheldVersions = 0,
  onUpgrade,
  // commit / deploy — mutually exclusive by dirty state: Commit shows when there
  // are uncommitted changes; Deploy shows when the project is clean.
  hasUncommittedChanges,
  // count of pending (uncommitted) changes — shown as a badge on Commit.
  commitCount = 0,
  onCommitClick,
  // Hangs "Discard all changes" off the Commit button. Absent ⇒ a plain
  // Commit button, which is what a host without a discard endpoint wants.
  onDiscardAll,
  onDeployClick,
  // cloud-only: a node in the action cluster at project depth, for example Merge.
  branchControls = null,
  // cloud-only: replaces the built-in Commit/Deploy button outright. Core folds
  // Commit together with Discard into one split control, which it can only do
  // if it owns the whole node — the dirty-state choice below cannot express
  // "one button with a menu hanging off it".
  renderAction,
  // Deploy is only meaningful where deploy exists (local CLI). Cloud has no
  // deploy yet, so it passes showDeploy=false to hide the button entirely.
  showDeploy = true,
  // user (cloud) — absent ⇒ local login/docs/community menu
  user,
  onSignOut,
  // cloud: items shown above "Sign out" in the user menu ({label, icon, onClick}).
  // The host app (core) supplies these so the shared viewer carries no app routes.
  userMenuItems,
  // cloud unifiers: a custom logo node (the account menu) and an "All branches"
  // link in the branch dropdown. Absent locally → plain logo, no all-branches.
  renderLogo,
  onAllBranches,
  // Local only: whether this serve holds a token for its host, and how to get
  // one ({authorized, host, authorizing, onAuthorize}). Passed IN rather than
  // read here, because this component is vendored into cloud, where there is
  // no local server to ask and `user` is supplied instead.
  authorization = {},
}) => {
  const location = useLocation();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const phone = useMediaQuery(theme.breakpoints.down('sm'));

  const resolvedBranch = currentBranch || branches[0];
  const resolvedProjects = projects && projects.length ? projects : currentProject ? [currentProject] : [{ id: 'project', name: 'Project' }];
  const resolvedProject = currentProject || resolvedProjects[0];
  const local = projectModes({ pathname: location.pathname });
  const resolvedModes = modes || localModes(local);
  const resolvedMode = modes ? activeMode : activeMode ?? local.active;
  const agentActive =
    Boolean(agent?.to) && projectModes({ pathname: location.pathname, agentBase: agent.to }).agent;

  // Bar variant by depth, from what the host passes:
  //   account (no branch, no modes) → logo + user
  //   branch  (branch, no modes)    → + branch pill
  //   project (branch + modes)      → + project segment, View | Edit, agent, status
  const showProject = resolvedModes.length > 0;
  const showCapsule = Boolean(resolvedBranch);

  const showVersions = showProject && Array.isArray(versions) && versions.length > 0 && currentVersion;
  const inHistory = showVersions && !currentVersion.live;
  // Withheld versions count: a plan that serves one version still says that
  // others exist.
  const showVersionPill =
    inHistory || (showVersions && (versions.length > 1 || (withheldVersions > 0 && Boolean(onUpgrade))));

  // Commit and Deploy are mutually exclusive by dirty state: a dirty project
  // shows Commit (changes must be committed before they can ship), and a clean
  // project shows Deploy where deploy exists (nothing to commit, ready to ship).
  // `renderAction` overrides the pair; `null` is a deliberate "no action at
  // all", which is why the check is against undefined rather than falsiness.
  const action =
    renderAction !== undefined ? (
      renderAction
    ) : hasUncommittedChanges ? (
      <CommitControl
        onClick={onCommitClick}
        compact={narrow}
        count={commitCount}
        onDiscardAll={onDiscardAll}
      />
    ) : showDeploy ? (
      <DeployButton onClick={onDeployClick} compact={narrow} />
    ) : null;

  const banner = inHistory && (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#f6ddda', borderBottom: '1px solid #edbcb5', color: '#7e352a', padding: '0 16px', height: 38, flexShrink: 0, fontSize: 13 }}>
      <FiClock size={16} />
      <span><strong style={{ fontWeight: 600 }}>Viewing history</strong> · deployed {currentVersion.ts}{currentVersion.who ? ` by ${currentVersion.who}` : ''} — read only</span>
      <button
        onClick={() => onVersionChange(versions.find(v => v.live) || versions[0])}
        style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, background: '#fff', border: '1px solid #e49b90', color: '#7e352a', fontSize: 12.5, fontWeight: 600, padding: '4px 11px', borderRadius: 99, cursor: 'pointer' }}
      >
        <FiX size={13} /> Back to live
      </button>
    </div>
  );

  // A phone is for viewing: outside View it offers only the way back.
  const offeredModes = phone
    ? resolvedModes.filter(mode => mode.id === 'view' && resolvedMode !== 'view')
    : resolvedModes;
  const modeSwitch = showProject && offeredModes.length > (phone ? 0 : 1) && (
    <ModeSwitch modes={offeredModes} activeMode={resolvedMode} compact={phone} />
  );

  const capsule = (
    <Capsule
      branches={branches}
      currentBranch={resolvedBranch}
      onBranchChange={onBranchChange}
      onAllBranches={onAllBranches}
      branchActions={branchActions}
      projects={resolvedProjects}
      currentProject={resolvedProject}
      onProjectChange={onProjectChange}
      narrow={narrow}
      showProject={showProject}
      phone={phone}
      tight={Boolean(modeSwitch)}
    />
  );

  const agentButton = showProject && agent && (
    <AgentButton {...agent} current={agent.current || agentActive} compact={narrow} />
  );

  if (narrow) {
    return (
      <nav className="sticky top-0 z-50">
        <div style={{ background: DARK, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px', height: 54 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: phone ? 8 : 10 }}>
            {renderLogo || <Link to="/"><img src={logo} alt="V" style={{ height: 26, width: 26, borderRadius: 6 }} /></Link>}
            {showCapsule && capsule}
            {modeSwitch}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: phone ? 8 : 12 }}>
            {agentButton}
            {showVersionPill && <VersionPill versions={versions} currentVersion={currentVersion} onVersionChange={onVersionChange} withheldVersions={withheldVersions} onUpgrade={onUpgrade} compact />}
            {showProject && branchControls}
            {showProject && action}
            <UserMenu user={user} onSignOut={onSignOut} items={userMenuItems} authorization={authorization} />
          </div>
        </div>
        {banner}
      </nav>
    );
  }

  return (
    <nav className="sticky top-0 z-50">
      <div style={{ background: DARK, display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 56, padding: '0 16px', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {renderLogo || <Link to="/"><img src={logo} alt="V" style={{ height: 30, width: 30, borderRadius: 7 }} /></Link>}
          {showCapsule && capsule}
          {modeSwitch}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {agentButton}
          {showVersionPill && <VersionPill versions={versions} currentVersion={currentVersion} onVersionChange={onVersionChange} withheldVersions={withheldVersions} onUpgrade={onUpgrade} />}
          {showProject && branchControls}
          {showProject && action}
          <div style={{ width: 1, height: 22, background: HAIR }} />
          <UserMenu user={user} onSignOut={onSignOut} items={userMenuItems} authorization={authorization} />
        </div>
      </div>
      {banner}
    </nav>
  );
};

export default TopNav;
