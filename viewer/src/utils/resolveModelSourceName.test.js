import { resolveModelSourceName } from './resolveModelSourceName';

const sources = [{ name: 'first' }, { name: 'second' }];

describe('resolveModelSourceName', () => {
  it('uses the model source ref', () => {
    expect(resolveModelSourceName('ref(second)', sources, { source_name: 'first' })).toBe('second');
  });

  it('uses the project default when the model has no source', () => {
    expect(resolveModelSourceName(null, sources, { source_name: 'second' })).toBe('second');
  });

  it('uses the first source when there is no default', () => {
    expect(resolveModelSourceName(null, sources, null)).toBe('first');
  });

  it('ignores an embedded source object', () => {
    expect(resolveModelSourceName({ type: 'duckdb' }, sources, { source_name: 'second' })).toBe(
      'second'
    );
  });

  it('returns null when nothing is known', () => {
    expect(resolveModelSourceName(null, [], null)).toBeNull();
  });
});
