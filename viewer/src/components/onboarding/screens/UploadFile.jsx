import React, { useEffect, useRef, useState } from 'react';
import { listProjectFiles, uploadProjectFile } from '../../../api/projectFiles';
import { testSourceConnection } from '../../../api/sources';
import useStore from '../../../stores/store';
import SetupSteps from '../SetupSteps';
import { currentRunIds, waitForSourceRun } from '../waitForSourceRun';

export const UPLOAD_ICON = <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />;

const COMPRESSED = /\.(gz|zst)$/i;

export function sourceNameFor(filename, taken = []) {
  const stem = filename.replace(COMPRESSED, '').replace(/\.[^.]*$/, '');
  let base = stem
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base || /^[0-9]/.test(base)) base = `file_${base}`.replace(/_+$/, '');
  const names = new Set(taken);
  let name = base;
  for (let n = 2; names.has(name); n += 1) name = `${base}_${n}`;
  return name;
}

const DATABASE_FILE_TYPES = ['duckdb', 'sqlite'];
// Spreadsheet headers are written for people ("Status (checked Nov 3)"); the
// source renames them so models can name each column without quotes.
const SPREADSHEET_FORMATS = ['csv', 'xlsx'];

export function sourceConfigFor(file, formats, name) {
  const format = formats.find(f => f.format === file.format);
  const type = format?.source_type || file.format;
  const pathKey = DATABASE_FILE_TYPES.includes(type) ? 'database' : 'file';
  return {
    name,
    type,
    [pathKey]: file.path,
    ...(SPREADSHEET_FORMATS.includes(file.format) && { normalize_names: true }),
  };
}

const megabytes = bytes => Math.round(bytes / 1024 / 1024);

const isAccepted = (name, extensions) =>
  extensions.some(extension => name.toLowerCase().endsWith(extension));

// A file dialog matches only a name's last extension, so '.csv.gz' needs '.gz'.
export const acceptFor = extensions =>
  [...new Set(extensions.flatMap(ext => [ext, ext.slice(ext.lastIndexOf('.'))]))].join(',');

export const UPLOAD_STEPS = [
  ['uploading', 'Copying the file into the project'],
  ['checking', 'Checking that Visivo can read it'],
  ['creating', 'Creating the source'],
  ['running', 'Running the source job'],
];
const BUSY = UPLOAD_STEPS.map(([key]) => key);

export function RunFailed({ error, onContinue }) {
  return (
    <>
      <div className="onb-upload__error" role="alert" data-testid="onb-run-failed">
        The source was created, but its first run failed: {error}
      </div>
      <button
        type="button"
        className="onb-btn onb-btn--primary"
        onClick={onContinue}
        data-testid="onb-run-failed-continue"
      >
        Continue anyway
      </button>
    </>
  );
}

export default function UploadFile({ onBack, onImported }) {
  const projectId = useStore(s => s.project?.id ?? null);
  const fetchSources = useStore(s => s.fetchSources);
  const saveSource = useStore(s => s.saveSource);
  const [formats, setFormats] = useState(null);
  const [maxBytes, setMaxBytes] = useState(null);
  const [phase, setPhase] = useState('choose');
  const [file, setFile] = useState(null);
  const [storedPath, setStoredPath] = useState(null);
  const [runFailure, setRunFailure] = useState(null);
  const [error, setError] = useState(null);
  const [over, setOver] = useState(false);
  const inputRef = useRef(null);
  const run = useRef(0);
  const abort = useRef(null);

  useEffect(() => {
    let live = true;
    listProjectFiles({ projectId })
      .then(body => {
        if (!live) return;
        setFormats(body.formats || []);
        setMaxBytes(body.max_bytes ?? null);
      })
      .catch(err => live && setError(err.message));
    return () => {
      live = false;
      run.current += 1;
      abort.current?.abort();
    };
  }, [projectId]);

  const extensions = (formats || []).flatMap(f => f.extensions);
  const labels = (formats || []).map(f => f.label).join(', ');
  const busy = BUSY.includes(phase);

  const fail = message => {
    setError(message);
    setPhase('error');
  };

  const start = async picked => {
    if (!picked || busy) return;
    if (!isAccepted(picked.name, extensions)) {
      fail(`Visivo can't import ${picked.name} yet. Use a ${labels || 'supported'} file.`);
      return;
    }
    if (maxBytes != null && picked.size > maxBytes) {
      fail(`${picked.name} is larger than ${megabytes(maxBytes)} MB.`);
      return;
    }
    const id = ++run.current;
    abort.current = new AbortController();
    setFile(picked);
    setStoredPath(null);
    setError(null);
    setRunFailure(null);
    setPhase('uploading');
    try {
      const version = await uploadProjectFile(picked, {
        projectId,
        signal: abort.current.signal,
      });
      if (id !== run.current) return;
      setStoredPath(version.path);
      setPhase('checking');
      await fetchSources?.();
      const taken = (useStore.getState().sources || []).map(s => s.name);
      const config = sourceConfigFor(version, formats, sourceNameFor(version.filename, taken));
      const tested = await testSourceConnection(config);
      if (id !== run.current) return;
      if (tested?.status !== 'connected') {
        throw new Error(`Could not read ${version.path}: ${tested?.error || 'unknown error'}`);
      }
      setPhase('creating');
      const before = await currentRunIds(projectId);
      const saved = await saveSource(config.name, config, { runAlways: true });
      if (id !== run.current) return;
      if (!saved.success) throw new Error(saved.error);
      setPhase('running');
      const built = await waitForSourceRun({
        projectId,
        before,
        sourceName: config.name,
        isCancelled: () => id !== run.current,
      });
      if (id !== run.current) return;
      if (built.outcome === 'failed') {
        setRunFailure({ error: built.error, config });
        return;
      }
      onImported(config);
    } catch (err) {
      if (id !== run.current) return;
      fail(err.message || 'Could not add the file.');
    }
  };

  const cancel = () => {
    run.current += 1;
    abort.current?.abort();
    setPhase('choose');
    setError(null);
  };

  const onDrop = e => {
    e.preventDefault();
    setOver(false);
    start(e.dataTransfer?.files?.[0]);
  };

  if (busy) {
    return (
      <div className="onb-upload" data-testid="onb-upload-progress">
        <h3 className="onb-upload__h">Adding your file</h3>
        <div className="onb-upload__file">
          <strong>{file?.name}</strong>
          <small>{storedPath ? `Saved as ${storedPath}` : 'Copying into files/'}</small>
        </div>
        <SetupSteps
          steps={UPLOAD_STEPS}
          phase={phase}
          failed={Boolean(runFailure)}
          label="Adding your file"
        />
        {runFailure ? (
          <RunFailed
            error={runFailure.error}
            onContinue={() => onImported(runFailure.config)}
          />
        ) : (
          <button type="button" className="onb-text-link" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="onb-upload">
      <button
        type="button"
        className="onb-upload__back"
        onClick={onBack}
        data-testid="onb-upload-back"
      >
        ← Back
      </button>
      <h3 className="onb-upload__h">A file. A source. Ready to explore.</h3>
      <p className="onb-upload__sub">
        We&rsquo;ll copy your file into the project&rsquo;s <code>files/</code> folder and create a
        source automatically.
      </p>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={acceptFor(extensions)}
        onChange={e => start(e.target.files?.[0])}
        data-testid="onb-upload-input"
      />
      <button
        type="button"
        className={`onb-upload__drop ${over ? 'is-over' : ''}`}
        disabled={formats === null}
        onClick={() => inputRef.current?.click()}
        onDragOver={e => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        data-testid="onb-upload-drop"
      >
        <span className="onb-door__icon">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {UPLOAD_ICON}
          </svg>
        </span>
        <span className="onb-upload__drop-title">Drop your data file here</span>
        <span className="onb-upload__drop-sub">or browse files on your computer</span>
        <span className="onb-upload__browse">Browse files</span>
      </button>
      {labels && (
        <p className="onb-upload__formats">
          {labels}
          {maxBytes != null && ` files up to ${megabytes(maxBytes)} MB`}
        </p>
      )}
      {error && (
        <div className="onb-upload__error" role="alert" data-testid="onb-upload-error">
          {error}
        </div>
      )}
      <p className="onb-upload__hint">An existing file is never overwritten.</p>
    </div>
  );
}
