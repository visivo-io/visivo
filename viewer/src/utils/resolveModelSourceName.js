import { parseRefValue } from './refString';

export const resolveModelSourceName = (source, sources, defaults) => {
  if (source && typeof source === 'string') return parseRefValue(source);
  const list = Array.isArray(sources) ? sources : [];
  return defaults?.source_name || list[0]?.name || null;
};

export default resolveModelSourceName;
