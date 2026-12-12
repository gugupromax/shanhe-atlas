'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { createValidationContext } = require('./harness');

test('dated search entries reuse their normalized text without changing or exposing results', () => {
  const { ctrl, sandbox, ROOT } = createValidationContext({ fastMode: true });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tang_741.js'), 'utf8'), sandbox);
  ctrl.year = 741;
  ctrl.dynastyIdx = ctrl._findDynastyIndex(ctrl.year);
  ctrl._fullSnapshotsLoaded = true;
  const base = ctrl._ensureSearchIndex();
  const index = ctrl._adminSearchIndex(base);
  const dated = index.filter(item => item.tangArea);
  assert.ok(dated.length > 250);
  const queries = ['蓝田县', '京畿道', "Chang'an"];
  const search = () => queries.map(query => JSON.stringify(ctrl._queryQuickSearch(query)));
  const expected = search();
  assert.equal(JSON.parse(expected[0])[0].titleZh, '蓝田县');
  const terms = dated.map(item => item._q);
  assert.ok(terms.every(Boolean));
  assert.ok(dated.every(item => !Object.keys(item).includes('_q')));
  assert.deepEqual(search(), expected);
  for (const [index, item] of dated.entries()) assert.equal(item._q, terms[index]);
});
