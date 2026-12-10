import { describe, expect, it } from 'vitest';
import { PlacesMirror } from './PlacesMirror';
import { ALPHA, BETA, DESIGN, GAMMA, node, sampleTree } from './placesTestKit';

function mirror() {
  const m = new PlacesMirror();
  m.load(sampleTree());
  return m;
}

describe('PlacesMirror', () => {
  it('reports nothing as changed after a load', () => {
    expect(mirror().takeChanges()).toEqual({ upserts: [], removed: [], tagsDirty: false });
  });

  it('replaces a node that is created twice instead of duplicating it', () => {
    const m = mirror();
    const again = node(BETA, DESIGN, 0, { title: 'Beta again', url: 'https://beta.test/' });

    expect(m.insert(again)).toBe(true);

    expect(m.childrenOf(DESIGN)).toEqual([BETA, ALPHA]);
    expect(m.get(ALPHA)!.index).toBe(1);
    expect(m.get(BETA)).toMatchObject({ title: 'Beta again', index: 0 });
  });

  it('refuses to move a folder into itself or below itself, and to add a node under an unknown parent', () => {
    const m = mirror();

    expect(m.move(DESIGN, DESIGN, 0)).toBe(false);
    expect(m.move(DESIGN, ALPHA, 0)).toBe(false); // Alpha sits inside Design
    expect(m.insert(node('orphan000001', 'missingParent', 0))).toBe(false);
    expect(m.get('orphan000001')).toBeUndefined();
  });

  it('counts each tag once per URL, case-insensitively, and drops it with the last bookmark', () => {
    const m = mirror();
    m.insert(node('twin00000001', DESIGN, 2, { url: 'https://gamma.test/' })); // a second bookmark at Gamma's URL
    m.setTags('twin00000001', ['UI', 'ref'], 1);

    expect(m.tagCounts()).toEqual([
      { name: 'ref', count: 1 },
      { name: 'ui', count: 2 },
    ]);

    m.remove(ALPHA);
    m.remove(GAMMA);
    m.remove('twin00000001');
    expect(m.tagCounts()).toEqual([]);
  });

  it('forgets a pending upsert of a node that is then removed', () => {
    const m = mirror();
    m.setKeywords(ALPHA, [{ keyword: 'a' }]);
    m.remove(DESIGN);

    const changes = m.takeChanges();

    // Every removed node is listed, the folder's descendants too.
    expect([...changes.removed].sort()).toEqual([ALPHA, BETA, DESIGN].sort());
    expect(changes.upserts.map((n) => n.guid)).not.toContain(ALPHA);
  });
});
