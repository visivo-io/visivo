import React from 'react';
import { Link } from 'react-router-dom';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { getTypeColors, getTypeIcon } from './views/common/objectTypeConfigs';
import { viewerPath } from '../contexts/viewerBase';
import { refPath } from './agent/agentRefs';

/**
 * An object or run the agent touched or named, rendered as somewhere you can go.
 *
 * Shared by the activity log, the per-turn tool calls and the links in a reply,
 * so every spelling of `type:name` agrees about where the thing lives.
 */
const AgentObjectLink = ({ object, label }) => {
  const { bg, text, border } = getTypeColors(object.type);
  const Icon = object.type === 'run' ? PlayArrowIcon : getTypeIcon(object.type);
  return (
    <Link
      to={viewerPath(refPath(object))}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-medium ${bg} ${text} ${border} hover:underline`}
      data-testid={`agent-action-object-${object.name}`}
      title={`${object.type} ${object.name}`}
    >
      {Icon && <Icon className="shrink-0" sx={{ fontSize: 14 }} />}
      {label || (object.type === 'run' ? 'run' : object.name)}
    </Link>
  );
};

export default AgentObjectLink;
