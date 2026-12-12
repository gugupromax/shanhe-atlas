'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createValidationContext } = require('./harness');

test('snapshot requests share each attempt and retry after any tested failure sequence', async () => {
  const { ctrl, sandbox, bootSnapshots, snapshots } = createValidationContext({ fastMode: true });
  const keys = Object.keys(snapshots).filter(key => !bootSnapshots[key] && snapshots[key].polities?.length).slice(0, 2);
  assert.equal(keys.length, 2);
  const requests = [];
  sandbox.document = {
    createElement: () => ({}),
    head: { appendChild: script => requests.push(script) },
  };
  const drawPhase = key => {
    ctrl.activeSnapKey = key;
    return new Promise(resolve => ctrl._withSnapshot(key, snap => resolve({ snap, active: ctrl.activeSnapKey })));
  };

  for (const pattern of [keys, keys.slice().reverse(), [keys[0], keys[0]]]) {
    const [firstKey, lastKey] = pattern;
    for (let failures = 0; failures <= 4; failures++) {
      requests.length = 0;
      sandbox.window.ATLAS_SNAPSHOTS = bootSnapshots;
      delete sandbox.window.ATLAS_FULL_SNAPSHOTS_LOADED;
      Object.assign(ctrl, {
        snapshots: bootSnapshots, _fullSnapshotsLoaded: false, _fullSnapshotsPromise: null, snapshotCache: {},
      });
      for (let attempt = 0; attempt <= failures; attempt++) {
        const firstDraw = drawPhase(firstKey);
        const preload = ctrl._ensureFullSnapshots();
        const lastDraw = drawPhase(lastKey);
        assert.equal(requests.length, attempt + 1);
        assert.equal(requests[attempt].src, requests[0].src);
        if (attempt < failures) {
          requests[attempt].onerror();
          assert.equal(await preload, bootSnapshots);
          const first = await firstDraw;
          assert.equal(first.snap.polities.length, 0);
          assert.equal(first.active, firstKey === lastKey ? null : lastKey);
          assert.equal((await lastDraw).snap.polities.length, 0);
          assert.equal(ctrl.activeSnapKey, null);
          assert.equal(ctrl._fullSnapshotsLoaded, false);
          assert.deepEqual(Object.keys(ctrl.snapshotCache), []);
        } else {
          sandbox.window.ATLAS_SNAPSHOTS = snapshots;
          sandbox.window.ATLAS_FULL_SNAPSHOTS_LOADED = true;
          requests[attempt].onload();
          assert.equal(await preload, snapshots);
          assert.equal((await firstDraw).snap, snapshots[firstKey]);
          assert.equal((await lastDraw).snap, snapshots[lastKey]);
        }
      }

      assert.equal(ctrl._fullSnapshotsLoaded, true);
      assert.equal(ctrl.activeSnapKey, lastKey);
      assert.equal((await drawPhase(lastKey)).snap, snapshots[lastKey]);
      assert.equal(requests.length, failures + 1);
    }
  }
});
