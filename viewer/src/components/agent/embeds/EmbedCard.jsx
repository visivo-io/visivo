import React, { Suspense, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import AgentObjectLink from '../../AgentObjectLink';
import { getTypeByValue, getTypeColors, getTypeIcon } from '../../views/common/objectTypeConfigs';
import { viewerPath } from '../../../contexts/viewerBase';
import { refPath } from '../agentRefs';
import useInView from './useInView';

export const VIZ_HEIGHT = 320;

class BodyBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const typeWord = type =>
  type === 'run' ? 'Run' : getTypeByValue(type)?.singularLabel || getTypeByValue(type)?.label || type;

/**
 * An object from a reply, shown in place: its header, a body that loads once
 * the card is near the screen, and an optional caption under it. A `bare` body
 * draws its own header.
 *
 * `Body` receives `{ object, onCaption, onMissing }`. It calls `onMissing` when
 * the object is no longer in the project, and the card becomes a pill.
 */
export default function EmbedCard({ object, label, Body, height = VIZ_HEIGHT, bare = false }) {
  const card = useRef(null);
  const inView = useInView(card);
  const [caption, setCaption] = useState(null);
  const [missing, setMissing] = useState(false);
  const { text } = getTypeColors(object.type);
  const Icon = object.type === 'run' ? PlayArrowIcon : getTypeIcon(object.type);

  if (missing) {
    return (
      <div className="my-2 flex items-center gap-2 text-xs text-gray-500" data-testid="agent-embed-missing">
        <AgentObjectLink object={object} label={label} />
        <span>is no longer in the project</span>
      </div>
    );
  }

  const placeholder = (
    <div
      className="animate-pulse bg-gray-50"
      style={{ height }}
      data-testid="agent-embed-skeleton"
    />
  );
  const failure = (
    <div className="px-3 py-2 text-xs text-highlight-700" data-testid="agent-embed-error">
      This did not load.
    </div>
  );

  return (
    <figure
      ref={card}
      className="my-2 overflow-hidden rounded-lg border border-gray-200 bg-white"
      data-testid={`agent-embed-${object.type}`}
    >
      {!bare && (
        <figcaption className="flex min-w-0 items-center gap-2 border-b border-gray-100 px-3 py-2 text-xs">
          {Icon && <Icon className={`shrink-0 ${text}`} sx={{ fontSize: 14 }} />}
          <b className="min-w-0 flex-1 truncate font-semibold text-gray-900">
            {label || object.name}
          </b>
          <span className="whitespace-nowrap text-gray-500">{typeWord(object.type)}</span>
          <Link
            to={viewerPath(refPath(object))}
            className="inline-flex items-center gap-0.5 whitespace-nowrap text-primary hover:underline"
          >
            Open
            <OpenInNewIcon sx={{ fontSize: 12 }} />
          </Link>
        </figcaption>
      )}
      {inView ? (
        <BodyBoundary fallback={failure}>
          <Suspense fallback={placeholder}>
            <Body
              object={object}
              height={height}
              onCaption={setCaption}
              onMissing={() => setMissing(true)}
            />
          </Suspense>
        </BodyBoundary>
      ) : (
        placeholder
      )}
      {caption && (
        <div className="border-t border-gray-100 bg-gray-50 px-3 py-1.5 text-xs text-gray-500">
          {caption}
        </div>
      )}
    </figure>
  );
}
