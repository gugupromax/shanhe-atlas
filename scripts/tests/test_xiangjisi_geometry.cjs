'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const THREE = require('../../vendor/three.min.js');

test('Xiangji Temple roof panels stay above and overhang the hall at any tested elevation', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../battles/xiangjisi.html'), 'utf8');
  const putStart = source.indexOf('  function put(');
  const putEnd = source.indexOf('\n  }', putStart) + '\n  }'.length;
  const templeStart = source.indexOf('  const tx=-33,tz=28');
  const templeEnd = source.indexOf('  const labelRoot=', templeStart);
  assert.ok(putStart >= 0 && putEnd > putStart && templeStart >= 0 && templeEnd > templeStart);
  const build = vm.runInNewContext(`height => {
    const scene = new T.Group(), box = new T.BoxGeometry();
    const elevation = () => height;
    const dirt = material, wood = material, tile = material, dark = material;
    ${source.slice(putStart, putEnd)}
    ${source.slice(templeStart, templeEnd)}
    return scene;
  }`, { T: THREE, material: new THREE.MeshStandardMaterial() });

  for (const elevation of [-50, -9.25, 0, 1.125, 32, 210]) {
    const temple = build(elevation);
    const [foundation, hall, roof] = temple.children;
    assert.ok(foundation.geometry.type === 'BoxGeometry' && hall.geometry.type === 'BoxGeometry');
    const wallBounds = new THREE.Box3().setFromObject(hall, true);
    const roofBounds = new THREE.Box3().setFromObject(roof, true);
    assert.ok(roofBounds.min.y > wallBounds.max.y, `Roof panels penetrate hall at ${elevation}`);
    for (const axis of ['x', 'z']) {
      assert.ok(roofBounds.min[axis] < wallBounds.min[axis] && roofBounds.max[axis] > wallBounds.max[axis],
        `Eaves must extend beyond the hall on ${axis}`);
    }
  }
});
