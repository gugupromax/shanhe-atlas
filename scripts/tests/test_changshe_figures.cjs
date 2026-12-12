'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const THREE = require('../../vendor/three.min.js');

test('the national renderer uses the shared recipe for four riders and fifteen guards',()=>{
  const window={};
  const read=name=>fs.readFileSync(path.join(__dirname,'../..',name),'utf8');
  vm.runInNewContext(read('battles/battle-units.js'),{window});
  const recipe=window.ChangsheFigures;
  const horse=recipe.parts(true).find(([role])=>role==='horse');
  assert.deepEqual(Array.from(horse),['horse','box','wood',0,.12,0,.19,.18,.26]);
  assert.equal(recipe.parts(false).some(([role])=>role==='horse'),false);
  assert.deepEqual(Array.from(recipe.standard[1]).slice(3),[-.84,.64,0,.39,.29,.035]);

  const source=read('terrain-app.js');
  const start=source.indexOf('  function createBattleCity(');
  const end=source.indexOf('  function moveBattleParty(',start);
  assert.ok(start>=0&&end>start);
  const build=vm.runInNewContext(source.slice(start,end)+'\ncreateBattleCity;',{
    THREE,window,cityCast:{'南阳':[['song-nanyang','南阳守军']]},
    partyScenes:{siege:['南阳','赵玖 · 赤心队']},battleCastStage:'siege',
    markerGroup:new THREE.Group(),screenLabels:[],terrainSurfaceHeight:()=>0,
    createSiegeRing:()=>new THREE.Group(),
    document:{createElement:()=>({dataset:{}})},$:()=>({append(){}}),
  });
  const site={name:'南阳',label:{point:new THREE.Vector3()}};
  build(site);
  const [{actor:guards}]=site.actors;
  const {actor:party}=site.addParty();
  assert.equal(guards.getObjectByName('cast-heads').count,15);
  assert.equal(guards.getObjectByName('mounts'),undefined);
  assert.equal(party.getObjectByName('party-horses').count,4);
  assert.equal(party.getObjectByName('cast-heads').count,4);
});
