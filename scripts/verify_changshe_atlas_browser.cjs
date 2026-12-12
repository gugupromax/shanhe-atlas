'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {loadPlaywright} = require('./load_playwright.cjs');
const {clickControl,terrainTestUrl} = require('./tests/terrain_browser_controls.cjs');

const selector = mode => `#views [data-atlas-view="${mode}"]`;
const legacyTerrain = /\/changshe-terrain(?:-data)?\.js$/;

async function openBattle(browser, base, viewport, {storyClock=false,partyLink=false,prepare}={}) {
  const context = await browser.newContext({viewport,reducedMotion:'reduce'});
  const page = await context.newPage();
  if(prepare)await prepare(page);
  if(storyClock)await page.clock.install();
  const errors = [], oldRequests = [], adminRequests = [], firstMaps = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const pathname=new URL(r.url()).pathname;
    if(legacyTerrain.test(pathname))oldRequests.push(r.url());
    if(pathname.endsWith('/period-admin.js'))adminRequests.push(r.url());
  });
  page.on('response',r=>{
    if(new URL(r.url()).pathname.endsWith('/assets/changshe-1128-base.webp'))firstMaps.push(r.status());
  });
  await context.addInitScript(()=>{
    window.testBattleMessages=[];
    window.addEventListener('message',event=>{
      if(event.source===parent&&['atlas-changshe-map','atlas-changshe-cast'].includes(event.data?.type))
        window.testBattleMessages.push(event.data);
    });
    // Three.js notifies its developer tools when the production scene is created.
    // Observe it without creating another renderer or changing the draw call.
    window.addEventListener('message',event=>{
      const m=event.data;
      if(event.source===parent && m?.type==='atlas-changshe-armies')window.testLatestArmies=m;
      if(m?.type==='surface' && m.quality==='detail') window.testDetailBounds=m.bounds;
      if(m?.type==='state')window.testView={seq:m.seq,reason:m.reason,center:m.center,widthKm:m.widthKm,locations:m.locations?.length};
      if(event.source===parent && m?.channel==='jiangshan-fusion' && m.type==='battle-cast'){
        window.testCastPacket=m;
        const stages=window.testCastStages??=[];
        if(stages.at(-1)!==m.stage)stages.push(m.stage);
      }
    });
    const events = window.__THREE_DEVTOOLS__ = new EventTarget();
    events.addEventListener('observe', e => {
      if(!e.detail.isScene)return;
      const scene=window.testTerrainScene=e.detail;
      const onAfterRender=scene.onAfterRender;
      scene.onAfterRender=function(renderer,world,camera,...rest){
        window.testTerrainCamera=camera;
        onAfterRender.call(this,renderer,world,camera,...rest);
      };
    });
  });
  const target=new URL('battles/changshe.html',base);
  if(partyLink)target.searchParams.set('view','zhao');
  await page.goto(target.href,{waitUntil:'domcontentloaded'});
  await page.locator(partyLink?selector('zhao')+'[aria-pressed=true]':'#intro-close').waitFor();
  assert.equal(await page.locator('#terrain-canvas,svg#map').count(),0);
  return {page,errors,oldRequests,adminRequests,firstMaps};
}

async function capture(page,name) {
  const dir = process.env.CHANGSHE_SCREENSHOTS;
  if (!dir) return;
  fs.mkdirSync(dir,{recursive:true});
  await page.screenshot({path:path.join(dir,name+'.png'),timeout:45000});
}

async function openTerrain(page) {
  const atlas = page.frameLocator('#national-atlas');
  const surface = atlas.frameLocator('#fusion-terrain');
  await surface.locator('body[data-surface-year="1128"][data-surface-quality="detail"]')
    .waitFor({state:'attached',timeout:270000});
  const geographic = await (await page.locator('#national-atlas').elementHandle()).contentFrame();
  const terrain = await (await geographic.locator('#fusion-terrain').elementHandle()).contentFrame();
  const canvas = terrain.locator('#canvas-host canvas');
  await canvas.waitFor();
  assert.equal(await geographic.locator('#fusion-terrain').count(),1);
  assert.equal(await terrain.locator('#canvas-host canvas').count(),1);
  await terrain.waitForFunction(()=>typeof window.ChangsheFigures?.slots==='function',null,{timeout:45000});
  assert.ok(await canvas.evaluate(c=>{
    const gl=c.getContext('webgl2') || c.getContext('webgl');
    return gl && !gl.isContextLost() && gl.drawingBufferWidth>0 && gl.getParameter(gl.CURRENT_PROGRAM)!==null;
  }));
  return {geographic,terrain,canvas};
}

async function waitForCity(terrain,city,visible) {
  await terrain.waitForFunction(({city,visible}) => {
    const root=window.testTerrainScene?.getObjectByName('ChangsheCity:'+city);
    if (!root) return !visible && Boolean(window.testTerrainScene);
    let walls=false,figures=false;
    window.testTerrainScene.traverseVisible(node=>{
      if (node===root) node.traverseVisible(part=>{
        if (!part.isMesh || !part.geometry?.attributes.position?.count) return;
        if (part.name==='city-walls') walls=true;
        if (part.name==='garrison-figures') figures=true;
      });
    });
    return visible ? walls && figures : !walls && !figures;
  },{city,visible},{timeout:45000}).catch(async error=>{
    const status=await terrain.evaluate(city=>({
      activeView:window.testView,detail:window.testDetailBounds,year:document.body.dataset.surfaceYear,
      selected:top.document.querySelector('#views [aria-pressed=true]')?.textContent,camera:parent.atlasApp?.camera,
      foundScene:Boolean(window.testTerrainScene),
      cityVisible:window.testTerrainScene?.getObjectByName('ChangsheCity:'+city)?.visible,
      labels:Array.from(document.querySelectorAll('.fusion-place.battle')).filter(el=>getComputedStyle(el).visibility==='visible').map(el=>el.textContent),
    }),city);
    throw new Error(city+' city visibility check timed out: '+JSON.stringify(status),{cause:error});
  });
}

async function checkCast(terrain,expected) {
  const armyIds=new Set(['han','jin','wuzhu','yue']);
  const attribute=id=>armyIds.has(id)?'data-army':'data-cast';
  for(const [id,name,visible] of expected){
    const caption=terrain.locator('.battle-cast-caption['+attribute(id)+'="'+id+'"]');
    if(visible)await caption.filter({hasText:name}).waitFor({state:'visible',timeout:30000});
    else await caption.waitFor({state:'hidden',timeout:30000});
    const result=await terrain.evaluate(id=>{
      const group=window.testTerrainScene.getObjectByName('ChangsheArmy:'+id)||
        window.testTerrainScene.getObjectByName('ChangsheCast:'+id);
      if(!group)return {visible:false};
      for(let node=group;node;node=node.parent)if(!node.visible)return {visible:false};
      const heads=group.getObjectByName('cast-heads');
      if(!heads?.isInstancedMesh || heads.count===0)return {visible:false};
      const stage=document.querySelector('#canvas-host canvas').getBoundingClientRect();
      const labels=Array.from(document.querySelectorAll('#labels button,.battle-cast-caption'))
        .filter(el=>getComputedStyle(el).visibility==='visible' && el.getClientRects().length)
        .map(el=>el.getBoundingClientRect());
      const transform=new THREE.Matrix4(),p=new THREE.Vector3();
      const columns=new Set(),rows=new Set();
      let clear=0;
      for(let i=0;i<heads.count;i++){
        heads.getMatrixAt(i,transform);
        p.setFromMatrixPosition(transform);
        columns.add(p.x.toFixed(4));rows.add(p.z.toFixed(4));
        p.applyMatrix4(heads.matrixWorld).project(window.testTerrainCamera);
        if(Math.abs(p.x)>1||Math.abs(p.y)>1||Math.abs(p.z)>1)continue;
        const x=stage.x+(p.x+1)*stage.width/2,y=stage.y+(1-p.y)*stage.height/2;
        if(!labels.some(r=>x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom))clear++;
      }
      const mounts=group.getObjectByName(id==='zhao'?'party-horses':'mounts');
      return {visible:true,clear,total:heads.count,rows:rows.size,columns:columns.size,mounts:mounts?.count||0};
    },id);
    assert.equal(result.visible,visible,id+' geometry visibility');
    if(visible){
      assert.ok(result.clear>=result.total/2,id+' heads visible and clear of labels: '+JSON.stringify(result));
      // The national map shows the Chixin party as four representative riders.
      const mounted=id==='zhao'||id==='jin'||id==='wuzhu'||id.startsWith('jin-');
      const [rows,columns]=id==='zhao'?[2,2]:mounted?[3,4]:[3,5];
      assert.deepEqual([result.rows,result.columns,result.total,result.mounts],
        [rows,columns,rows*columns,mounted?rows*columns:0],id+' displays its expected formation and mount count');
    }
  }
  const boxes=await Promise.all(expected.filter(([, ,visible])=>visible).map(([id])=>
    terrain.locator('.battle-cast-caption['+attribute(id)+'="'+id+'"]').evaluate(el=>el.getBoundingClientRect().toJSON())));
  for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i+1)) {
    assert.ok(a.bottom<=b.top||b.bottom<=a.top||a.right<=b.left||b.right<=a.left,'Character labels must not overlap');
  }
}

async function checkSiegeRing(terrain,city,besieged){
  await terrain.waitForFunction(({city,besieged})=>{
    const site=window.testTerrainScene?.getObjectByName('ChangsheCity:'+city);
    const ring=site?.getObjectByName('ChangsheSiege:'+city);
    if(!site||!ring)return false;
    if(!besieged)return !ring.visible;
    if(!ring.visible||!site.visible||!ring.getObjectByName('siege-pennants')?.isInstancedMesh)return false;
    const outline=new THREE.Box3().setFromObject(ring);
    const walls=new THREE.Box3().setFromObject(site.getObjectByName('city-walls'));
    return outline.min.x<walls.min.x&&outline.max.x>walls.max.x&&
      outline.min.z<walls.min.z&&outline.max.z>walls.max.z;
  },{city,besieged},{timeout:30000});
}

async function checkPartyCity(terrain,city){
  await terrain.waitForFunction(city=>{
    const parties=[];
    window.testTerrainScene.traverseVisible(node=>{
      if(node.name==='ChangsheCast:zhao')parties.push(node);
    });
    const party=parties[0], horses=party?.getObjectByName('party-horses');
    return parties.length===1 && party.parent.name==='ChangsheCity:'+city &&
      horses?.isInstancedMesh && horses.count===4;
  },city,{timeout:30000});
}

const changsheCast=()=>[['han','韩世忠',true],['jin','挞懒',true]];
const party=['zhao','赤心队',true];
const nanyangCast=[['song-nanyang','南阳守军',true],['wuzhu','兀术',true]];
const westCast=[['li','李彦仙',true],['jin-west','西路军',true]];
async function setCastStage(page,terrain,stage,progress=0,follow=false) {
  await page.evaluate(({stage,progress,follow})=>{
    const atlas=document.getElementById('national-atlas').contentWindow;
    const towns=Object.fromEntries(window.atlasCampaignDemo.fronts.map(front=>[front.id,front.geo]));
    const end=stage==='journey'||stage==='yanling'?towns.yanling:stage==='siege'?towns.nanyang:towns.changshe;
    const frame=atlas.testLatestArmies;
    const emperor=frame.units.find(unit=>unit.id==='emperor');
    const start=stage==='journey'?[emperor.lon,emperor.lat]:stage==='reinforcing'?towns.yanling:end;
    const [lon,lat]=start.map((v,i)=>v+(end[i]-v)*progress);
    atlas.postMessage({...frame,units:frame.units.map(unit=>unit.id==='emperor'?{...unit,lon,lat}:unit)},location.origin);
    atlas.postMessage({type:'atlas-changshe-cast',stage,progress,follow},location.origin);
  },{stage,progress,follow});
  await terrain.waitForFunction(({stage,progress})=>window.testCastPacket?.stage===stage &&
    (window.testCastPacket.progress??0)===progress,{stage,progress});
}

async function sampleParty(terrain) {
  return terrain.evaluate(()=>{
    const group=window.testTerrainScene.getObjectByName('ChangsheCast:zhao');
    const p=group.getWorldPosition(new THREE.Vector3());
    const {x,z}=p;
    p.project(window.testTerrainCamera);
    const rect=document.querySelector('#canvas-host canvas').getBoundingClientRect();
    const sx=rect.x+(p.x+1)*rect.width/2, sy=rect.y+(1-p.y)*rect.height/2;
    const label=document.querySelector('[data-cast=zhao]'), box=label.getBoundingClientRect();
    return {uuid:group.uuid,x,z,mounts:group.getObjectByName('party-horses').count,
      clock:top.document.getElementById('clock').textContent,stage:window.testCastPacket.stage,
      caption:label.textContent,shown:getComputedStyle(label).visibility==='visible',
      screenGap:Math.hypot(Math.max(0,box.left-sx,sx-box.right),Math.max(0,box.top-sy,sy-box.bottom))};
  });
}
const travelDistance=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);

async function checkDepartureMotion(page,terrain) {
  await terrain.waitForFunction(()=>window.testCastPacket?.stage==='journey'&&window.testCastPacket.progress>.08);
  await clickControl(page,'#play');
  await page.waitForFunction(()=>document.getElementById('play').textContent==='继续');
  // Allow the final clock message to reach the nested iframe before sampling the pause.
  await page.waitForTimeout(350);
  const paused=await sampleParty(terrain);
  assert.match(paused.caption,/途中/);
  await capture(page,'南阳出发-暂停');
  await page.waitForTimeout(1200);
  const still=await sampleParty(terrain);
  assert.equal(paused.clock,still.clock);
  assert.equal(paused.uuid,still.uuid);
  assert.ok(travelDistance(paused,still)<.01,'paused party should keep its world position');
  await clickControl(page,'#play');
  await terrain.waitForFunction(({x,z})=>{
    const group=window.testTerrainScene.getObjectByName('ChangsheCast:zhao');
    const p=group.getWorldPosition(new THREE.Vector3());
    return window.testCastPacket.stage==='journey'&&Math.hypot(p.x-x,p.z-z)>8;
  },still,{timeout:25000});
  const moving=await sampleParty(terrain);
  assert.equal(still.uuid,moving.uuid,'keep the same four-rider model during a travel leg');
  assert.equal(moving.mounts,4);
  assert.ok(moving.shown&&moving.screenGap<100,'travelling caption stays beside the visible party: '+JSON.stringify(moving));
  await capture(page,'赴鄢陵途中-继续');
  console.log('PASS journey: actual UI pause and resume, model displacement:',travelDistance(paused,moving).toFixed(1));
}

async function checkScale(geographic,near) {
  const {label,km}=await geographic.evaluate(()=>{
    const app=window.atlasApp,c=app.camera,r=app.svg.getBoundingClientRect();
    const span=document.getElementById('scale-ruler-bar').getBoundingClientRect().width;
    const units=span/Math.min(r.width/c.w,r.height/c.h);
    const [lon,lat]=app.projector.toGeo(c.x+c.w/2,c.y+c.h/2);
    const [end]=app.projector.toGeo(c.x+c.w/2+units,c.y+c.h/2);
    const halfArc=Math.cos(lat*Math.PI/180)*Math.sin((end-lon)*Math.PI/360);
    const scaleText=document.getElementById('scale-label-text').textContent.trim();
    const meters=/\d\s*(?:m|米)$/i.test(scaleText);
    return {label:parseFloat(scaleText)/(meters?1000:1),
      km:12742*Math.asin(Math.abs(halfArc))};
  });
  assert.ok(Math.abs(label-km)<Math.max(.05,km*.06),'Scale label '+label+' km for '+km.toFixed(1)+' km on map');
  assert.ok(near ? label<20 : label>=50,'Expected '+(near?'local':'national')+' scale; got '+label+' km');
}
async function waitDetail(terrain,lon) {
  await terrain.waitForFunction(lon=>{
    const b=window.testDetailBounds;
    return b && (lon===null ? b[2]-b[0]>10 : Math.abs((b[0]+b[2])/2-lon)<.5 && b[2]-b[0]<4);
  },lon,{timeout:120000});
}

async function checkCloserDetail(page,terrain,canvas) {
  const span=await terrain.evaluate(()=>window.testDetailBounds[2]-window.testDetailBounds[0]);
  const r=await canvas.boundingBox();
  await page.mouse.move(r.x+r.width*.5,r.y+r.height*.58);
  for(let step=0;step<3;step++)await page.mouse.wheel(0,-200);
  await terrain.waitForFunction(oldWidth=>{
    const b=window.testDetailBounds;
    return b && Math.abs((b[0]+b[2])/2-113.82)<.5 && (b[2]-b[0])<oldWidth*.75;
  },span,{timeout:90000});
  await page.locator(selector('changshe')).click();
  await terrain.waitForFunction(width=>window.testDetailBounds[2]-window.testDetailBounds[0]>=width*.95,span);
}

async function clickTown(page,terrain,name,card) {
  const town = terrain.locator('button.fusion-place.battle').filter({hasText:name});
  await town.click();
  await page.locator('#situation-front-'+card).waitFor();
  if(card===2)assert.match(await page.locator('#situation-front-2').innerText(),/李彦仙/);
  await page.locator('#situation-close').click();
  await page.locator('#situation-intro').waitFor({state:'hidden'});
}

async function desktop(browser,base) {
  const {page,errors,oldRequests,adminRequests,firstMaps} = await openBattle(browser,base,{width:1440,height:900});
  try {
    await page.locator('#intro-close').click();
    const {geographic,terrain,canvas}=await openTerrain(page);
    await waitForCity(terrain,'长社',true);
    await waitDetail(terrain,113.82);
    await checkScale(geographic,true);
    await terrain.waitForFunction(()=>window.testCastStages?.includes('siege'));
    await checkCast(terrain,changsheCast(true));
    await checkSiegeRing(terrain,'长社',true);
    await capture(page,'长社被围');
    await checkCloserDetail(page,terrain,canvas);
    // Replay the story's two boundary messages through the real parent bridge without
    // advancing the gameplay clock or changing the camera.
    for(const stage of ['relieved','siege']){
      await setCastStage(page,terrain,stage);
      await checkCast(terrain,changsheCast(stage==='siege'));
      await checkSiegeRing(terrain,'长社',stage==='siege');
      await checkSiegeRing(terrain,'南阳',true);
      await checkPartyCity(terrain,stage==='siege'?'南阳':'长社');
    }
    await clickTown(page,terrain,'长社',1);
    assert.ok(await page.locator('#play').isEnabled(),'Playback enabled after closing the town card');
    await clickControl(page,'#play');
    await page.waitForFunction(()=>document.getElementById('clock').textContent!=='0:00');
    await clickControl(page,'#play');
    const elapsed=await page.locator('#clock').textContent();
    await page.locator(selector('overview')).click();
    await waitForCity(terrain,'长社',false);
    assert.equal(await terrain.locator('.battle-cast-caption:visible').count(),0);
    const before=await geographic.evaluate(()=>({...window.atlasApp.camera}));
    await waitDetail(terrain,null);
    await checkScale(geographic,false);
    const checkOverviewDots=()=>terrain.evaluate(()=>{
      const canvas=document.querySelector('#canvas-host canvas').getBoundingClientRect();
      return ['长社','南阳','陕州','鄢陵'].map(name=>{
        const dot=document.querySelector('.battle-city-dot[data-city="'+name+'"]');
        if(!dot || getComputedStyle(dot).visibility!=='visible' || !dot.getClientRects().length)return {name};
        const box=dot.getBoundingClientRect(), x=box.x+box.width/2,y=box.y+box.height/2;
        const city=window.testTerrainScene.getObjectByName('ChangsheCity:'+name);
        const center=city.getWorldPosition(new THREE.Vector3()).project(window.testTerrainCamera);
        const error=Math.hypot(x-(canvas.x+(center.x+1)*canvas.width/2),y-(canvas.y+(1-center.y)*canvas.height/2));
        return {name,error,x,y};
      });
    });
    const overviewDots=await checkOverviewDots();
    assert.ok(overviewDots.every(dot=>dot.error<3),JSON.stringify(overviewDots));
    await capture(page,'宋金全国形势');
    const overviewCanvas=await canvas.boundingBox();
    await page.mouse.move(overviewCanvas.x+overviewCanvas.width*.4,overviewCanvas.y+overviewCanvas.height*.55);
    await page.mouse.down();
    await page.mouse.move(overviewCanvas.x+overviewCanvas.width*.4+40,overviewCanvas.y+overviewCanvas.height*.55+12,{steps:8});
    await page.mouse.up();
    await terrain.waitForFunction(x=>Math.abs(document.querySelector('.battle-city-dot[data-city="长社"]').getBoundingClientRect().x-x)>8,overviewDots[0].x);
    assert.ok((await checkOverviewDots()).every(dot=>dot.error<3),'Overview dots stay on their cities after panning');
    await page.locator(selector('shanzhou')).click();
    await geographic.waitForFunction(width=>window.atlasApp.camera.w<width*.5,before.w);
    await waitForCity(terrain,'陕州',true);
    await terrain.locator('.battle-city-dot[data-city="陕州"]').waitFor({state:'hidden'});
    await waitDetail(terrain,111.19);
    await checkScale(geographic,true);
    await setCastStage(page,terrain,'relieved');
    await checkCast(terrain,westCast);
    await capture(page,'陕州近景');
    await clickTown(page,terrain,'陕州',2);
    assert.equal(await page.locator('#clock').textContent(),elapsed);
    assert.equal(await (await geographic.locator('#fusion-terrain').elementHandle()).contentFrame(),terrain);
    const box=await canvas.boundingBox();
    assert.ok(box && box.width>0 && box.height>0);
    const x=box.x+box.width*.57,y=box.y+box.height*.47;
    await page.mouse.move(x,y);
    const width=await geographic.evaluate(()=>window.atlasApp.camera.w);
    await page.mouse.wheel(0,-240);
    await geographic.waitForFunction(w=>window.atlasApp.camera.w<w*.99,width);
    const start=await geographic.evaluate(()=>window.atlasApp.camera.x);
    await page.mouse.down();
    await page.mouse.move(x+65,y+20,{steps:6});
    await page.mouse.up();
    await geographic.waitForFunction(x=>Math.abs(window.atlasApp.camera.x-x)>.1,start);
    await page.locator('#intro-open').click();
    await page.locator('#situation-tabs [data-front="0"]').click();
    await page.locator('#situation-close').click();
    await waitDetail(terrain,112.53);
    await checkCast(terrain,nanyangCast);
    // Restore the bridge after the independent western-view relief probe.
    await setCastStage(page,terrain,'siege');
    await page.locator('#reset').click();
    await page.locator('#situation-intro [data-atlas-view="zhao"]').click();
    await waitDetail(terrain,112.53);
    await checkPartyCity(terrain,'南阳');
    await checkCast(terrain,[...nanyangCast,party]);
    assert.equal(await page.locator(selector('zhao')).getAttribute('aria-pressed'),'true');
    await capture(page,'南阳赵玖赤心队');
    await clickControl(page,'#play');
    const depart=page.getByRole('button',{name:'南阳佯动 · 赵玖绕行',exact:true});
    await depart.click({timeout:45000});
    await checkDepartureMotion(page,terrain);
    await terrain.waitForFunction(()=>window.testCastStages.at(-1)==='yanling',null,{timeout:60000});
    await waitDetail(terrain,114.18);
    await checkPartyCity(terrain,'鄢陵');
    await checkCast(terrain,[['yue','岳飞',true],party]);
    const arrived=await sampleParty(terrain);
    await page.waitForTimeout(650);
    assert.ok(travelDistance(arrived,await sampleParty(terrain))<.01,'party rests at the destination');
    await capture(page,'鄢陵会合');
    await page.locator(selector('changshe')).click();
    await waitDetail(terrain,113.82);
    for(const stage of ['reinforcing','joined','relieved','aftermath']){
      await setCastStage(page,terrain,stage,stage==='reinforcing'?1:0);
      const besieged=stage==='reinforcing'||stage==='joined';
      await checkPartyCity(terrain,'长社');
      await checkCast(terrain,[...changsheCast(besieged),party]);
      await checkSiegeRing(terrain,'长社',besieged);
      if(stage==='relieved')await capture(page,'长社解围');
    }
    await page.locator('#reset').click();
    await page.locator('#situation-intro [data-atlas-view="zhao"]').click();
    await waitDetail(terrain,112.53);
    await checkPartyCity(terrain,'南阳');
    const reset=await sampleParty(terrain);
    assert.equal(reset.stage,'siege');
    assert.equal(reset.clock,'0:00');
    assert.deepEqual(errors,[]);
    assert.deepEqual(oldRequests,[]);
    assert.deepEqual(adminRequests,[],'A battle map with hidden county labels must skip the county package');
    assert.ok(firstMaps.some(status=>status===200||status===304),'The prepared 1128 first map must load');
    console.log('PASS desktop: one national WebGL scene, city models at both sites, national overview, city cards, wheel, drag and playback.');
  } finally { await page.context().close(); }
}

async function mobile(browser,base,flat) {
  const {page,errors,oldRequests}=await openBattle(browser,base,{width:390,height:844},{partyLink:!flat});
  try {
    if(flat){
      await page.locator('#situation-intro [data-atlas-view="shanzhou"]').click();
      const atlas=page.frameLocator('#national-atlas');
      await atlas.locator('#fusion-status').filter({hasText:/失败|平面/}).waitFor({state:'attached',timeout:90000});
      const retry=page.getByRole('button',{name:'重试 3D',exact:true});
      await retry.waitFor({timeout:30000});
      const reloaded=page.waitForRequest(/\/terrain\.html\?/, {timeout:15000});
      await retry.click();
      await reloaded;
      await retry.waitFor({timeout:30000});
      await atlas.locator('.changshe-town-dot[data-town="shanzhou"]').waitFor({state:'visible'});
      await atlas.locator('.changshe-towns button').filter({hasText:'陕州'}).click();
      assert.match(await page.locator('#situation-front-2').innerText(),/李彦仙/);
      await page.locator('#situation-close').click();
      await page.locator(selector('changshe')).click();
      await atlas.locator('.changshe-towns button').filter({hasText:'长社'}).click();
      await page.locator('#situation-front-1').waitFor();
    }else{
      const {terrain}=await openTerrain(page);
      await waitDetail(terrain,112.53);
      await checkPartyCity(terrain,'南阳');
      await checkCast(terrain,[...nanyangCast,party]);
      await checkSiegeRing(terrain,'南阳',true);
      await capture(page,'赵玖赤心队手机');
      const start=await sampleParty(terrain);
      await setCastStage(page,terrain,'journey',.03,true);
      await terrain.waitForFunction(({x,z})=>{
        const p=window.testTerrainScene.getObjectByName('ChangsheCast:zhao').getWorldPosition(new THREE.Vector3());
        return Math.hypot(p.x-x,p.z-z)>1;
      },start);
      const moved=await sampleParty(terrain);
      assert.equal(start.uuid,moved.uuid);
      assert.ok(moved.shown&&moved.screenGap<100,'mobile moving label stays with its four riders: '+JSON.stringify(moved));
      await setCastStage(page,terrain,'siege');
      await page.locator(selector('shanzhou')).click();
      await waitForCity(terrain,'陕州',true);
      await waitDetail(terrain,111.19);
      await capture(page,'陕州手机');
      await clickTown(page,terrain,'陕州',2);
      await page.locator(selector('changshe')).click();
      await waitDetail(terrain,113.82);
      await checkCast(terrain,changsheCast(true));
      await checkSiegeRing(terrain,'长社',true);
      await capture(page,'长社被围手机');
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(oldRequests,[]);
    console.log('PASS mobile: '+(flat?'WebGL retry and both flat-map cards accessible.':'WebGL western front and Li Yanxian card.'));
  } finally { await page.context().close(); }
}

// Advance only the test browser clock; controls, novel events and focus messages
// are still produced by the same public UI and story engine as normal playback.
async function followStory(browser,base){
  const {page,errors}=await openBattle(browser,base,{width:1100,height:790},{storyClock:true});
  try{
    await page.locator('#situation-intro [data-atlas-view="zhao"]').click();
    const atlas=await (await page.locator('#national-atlas').elementHandle()).contentFrame();
    const expectFocus=async(mode,stage)=>{
      await atlas.waitForFunction(({mode,stage})=>{
        const m=window.testBattleMessages??[];
        return m.filter(msg=>msg.type==='atlas-changshe-map').at(-1)?.mode===mode &&
          m.filter(msg=>msg.type==='atlas-changshe-cast').at(-1)?.stage===stage;
      },{mode,stage});
    };
    const action=index=>page.locator('#orders button').nth(index);
    await expectFocus('nanyang','siege');
    await page.locator('#play').click();
    await page.clock.fastForward(16000);
    await action(1).click();
    await expectFocus('nanyang','journey');
    const flatParty=atlas.locator('.changshe-travelling-party');
    await flatParty.waitFor();
    const flatPosition=()=>flatParty.evaluate(el=>{
      const a=window.atlasApp,c=a.camera,r=a.svg.getBoundingClientRect();
      const scale=Math.min(r.width/c.w,r.height/c.h);
      return [c.x+(parseFloat(el.style.left)-(r.width-c.w*scale)/2)/scale,
        c.y+(parseFloat(el.style.top)-(r.height-c.h*scale)/2)/scale];
    });
    const flatStart=await flatPosition();
    await page.clock.fastForward(2000);
    await atlas.waitForFunction(()=>window.testBattleMessages.filter(m=>m.type==='atlas-changshe-cast').at(-1)?.progress>.06);
    const flatLater=await flatPosition();
    assert.ok(Math.hypot(flatLater[0]-flatStart[0],flatLater[1]-flatStart[1])>.01,'Flat travel marker advances even when its camera follows');
    await page.clock.fastForward(19000);
    await expectFocus('yanling','yanling');
    await flatParty.waitFor();
    const outside=await flatPosition();
    const city=await atlas.evaluate(()=>atlasApp.projector.toScreen(114.18,34.1));
    assert.ok(Math.hypot(city[0]-outside[0],city[1]-outside[1])>.01,'Flat meeting marker stays outside Yanling');
    await action(2).click();
    await action(3).click();
    await page.locator('#scene-dialog form button').click();
    await action(4).click();
    await page.clock.fastForward(90000);
    await expectFocus('changshe','reinforcing');
    for(const name of ['清潩水','浊潩水']){
      const river=atlas.locator('.changshe-rivers polyline[data-river="'+name+'"]');
      await river.waitFor({state:'visible'});
      assert.ok(await river.evaluate(el=>el.getTotalLength()>0));
      await atlas.locator('.changshe-rivers text[data-river="'+name+'"]').waitFor({state:'visible'});
    }
    await atlas.waitForFunction(()=>window.testBattleMessages.filter(m=>m.type==='atlas-changshe-cast').at(-1)?.progress===1);
    await page.locator(selector('shanzhou')).click();
    await action(5).click();
    for(let i=0;i<60;++i){
      await page.clock.fastForward(1500);
      if((await page.locator('#play').innerText())==='战役结束')break;
    }
    await expectFocus('shanzhou','aftermath');
    const messages=await atlas.evaluate(()=>window.testBattleMessages);
    const stages=messages.filter(m=>m.type==='atlas-changshe-cast').map(m=>m.stage);
    assert.ok(stages.includes('joined')&&stages.includes('relieved'),'Playback reached meeting and relief');
    assert.equal(await page.locator(selector('zhao')).getAttribute('aria-pressed'),'false');
    assert.deepEqual(errors,[]);
    console.log('PASS story: following Zhao uses actual chapter changes, manual western view stays selected through the ending.');
  }finally{await page.context().close();}
}

async function riverBattle(browser,base){
  const {page,errors}=await openBattle(browser,base,{width:1280,height:800},{storyClock:true});
  try {
    await page.locator('#intro-close').click();
    const {terrain}=await openTerrain(page);
    const hanAnchor=()=>terrain.evaluate(()=>{
      const unit=window.testTerrainScene.getObjectByName('ChangsheArmy:han');
      const {x,z}=unit.getWorldPosition(new THREE.Vector3());
      return {uuid:unit.uuid,x,z};
    });
    const openingHan=await hanAnchor();
    const action=index=>page.locator('#orders button').nth(index);
    const play=page.locator('#play');
    await play.click();
    await page.clock.fastForward(16000);
    await action(1).click();
    await page.clock.fastForward(21000);
    const meetingState=()=>terrain.evaluate(()=>{
      const scene=window.testTerrainScene;
      const city=scene.getObjectByName('ChangsheCity:鄢陵');
      const party=scene.getObjectByName('ChangsheCast:zhao');
      const yue=scene.getObjectByName('ChangsheArmy:yue');
      const horses=party.getObjectByName('party-horses');
      const walls=new THREE.Box3().setFromObject(city.getObjectByName('city-walls'));
      const box=new THREE.Box3().setFromObject(horses);
      const zhao=party.getWorldPosition(new THREE.Vector3()), commander=yue.getWorldPosition(new THREE.Vector3());
      return {
        uuid:party.uuid,x:zhao.x,z:zhao.z,
        outside:box.max.x<walls.min.x||box.min.x>walls.max.x||box.max.z<walls.min.z||box.min.z>walls.max.z,
        inside:zhao.x>walls.min.x&&zhao.x<walls.max.x&&zhao.z>walls.min.z&&zhao.z<walls.max.z,
        closerToYue:zhao.distanceTo(commander)<zhao.distanceTo(city.getWorldPosition(new THREE.Vector3())),
      };
    });
    await action(2).waitFor({state:'visible'});
    await page.waitForTimeout(350);
    const meeting=await meetingState();
    assert.ok(meeting.outside&&meeting.closerToYue,'All riders meet Yue outside Yanling: '+JSON.stringify(meeting));
    await page.clock.fastForward(2000);
    assert.deepEqual(await meetingState(),meeting,'Party waits outside until ordered into Yanling');
    await capture(page,'yanling-outside');
    await action(2).click();
    await action(3).waitFor({state:'visible'});
    await page.waitForTimeout(350);
    const inside=await meetingState();
    assert.ok(inside.inside&&inside.uuid===meeting.uuid,'Same party enters Yanling after the order: '+JSON.stringify(inside));
    await action(3).click();
    await page.locator('#scene-dialog form button').click();
    // A manually selected battlefield camera stays at the crossing through contact.
    await page.locator(selector('changshe')).click();
    const approach=()=>terrain.evaluate(()=>{
      const units={};
      for(const id of ['xu','river-jin','yue']){
        const model=window.testTerrainScene.getObjectByName('ChangsheArmy:'+id);
        if(!model?.visible)throw new Error('Missing approach model: '+id);
        const {x,z}=model.getWorldPosition(new THREE.Vector3());
        units[id]={uuid:model.uuid,x,z};
      }
      return units;
    });
    await terrain.evaluate(()=>{
      window.testMaOpacity=[];
      const scene=window.testTerrainScene,rendered=scene.onAfterRender;
      scene.onAfterRender=function(...args){
        rendered.apply(this,args);
        const ma=scene.getObjectByName('ChangsheArmy:ma');
        if(ma?.visible)window.testMaOpacity.push(ma.getObjectByName('cast-heads').material.opacity);
      };
    });
    await action(4).click();
    await terrain.waitForFunction(()=>window.testMaOpacity.includes(1));
    const entering=await terrain.evaluate(()=>window.testMaOpacity);
    assert.ok(entering.some(opacity=>opacity>0&&opacity<1),'Ma enters gradually on the battlefield');
    assert.deepEqual(await hanAnchor(),openingHan,'Han keeps the same miniature and coordinates across the chapter change');
    const journal=page.locator('#journal');
    await journal.getByText(/岳飞转兵长社/).waitFor({state:'attached'});
    await play.click();
    await page.waitForTimeout(250);
    const approaching=await approach();
    await page.clock.fastForward(1800);
    assert.deepEqual(await approach(),approaching,'approach stops when paused');
    await play.click();
    await page.waitForTimeout(900);
    const moving=await approach();
    assert.equal(await journal.getByText(/清潩水 · 金骑扑向徐庆阵/).count(),0);
    for(const id of ['xu','river-jin','yue']){
      assert.equal(moving[id].uuid,approaching[id].uuid);
      assert.ok(travelDistance(moving[id],approaching[id])>.01,id+' moves before contact');
    }
    if(process.env.CHANGSHE_SCREENSHOTS){
      await page.waitForTimeout(2300);
      await play.click();
      await capture(page,'approaching-crossing');
      await play.click();
    }
    await journal.getByText(/清潩水 · 金骑扑向徐庆阵/).waitFor({state:'attached'});
    const contact=await approach();
    for(const id of ['xu','river-jin','yue'])assert.equal(contact[id].uuid,moving[id].uuid,id+' persists into contact');
    const positions=()=>terrain.evaluate(()=>{
      const units={};
      for(const id of ['xu','wang','yue','han']){
        const model=window.testTerrainScene.getObjectByName('ChangsheArmy:'+id);
        if(!model?.visible)throw new Error('Missing visible battle miniature: '+id);
        const p=model.getWorldPosition(new THREE.Vector3());
        units[id]={x:p.x,z:p.z};
      }
      return units;
    });
    const before=await positions();
    await journal.getByText(/徐庆阵溃，王彦抢渡/).waitFor({state:'attached'});
    await play.click();
    await page.waitForTimeout(300);
    const paused=await positions();
    await page.clock.fastForward(2000);
    assert.deepEqual(await positions(),paused,'all four units stop with the battle clock');
    await play.click();
    await journal.getByText(/八字军在上游站稳/).waitFor({state:'attached'});
    const crossed=await positions();
    const heads=await terrain.evaluate(()=>{
      const sizes={};
      for(const [id,model] of [['赵玖','ChangsheCast:zhao'],['韩世忠','ChangsheArmy:han'],
        ['岳飞','ChangsheArmy:yue'],['渡河金骑','ChangsheArmy:river-jin']]){
        const heads=window.testTerrainScene.getObjectByName(model).getObjectByName('cast-heads');
        const first=new THREE.Matrix4();
        heads.getMatrixAt(0,first);
        first.premultiply(heads.matrixWorld);
        sizes[id]=new THREE.Vector3().setFromMatrixScale(first).y;
      }
      return sizes;
    });
    const heights=Object.values(heads);
    assert.ok(Math.max(...heights)/Math.min(...heights)<1.01,'soldier and rider heads share one world scale: '+JSON.stringify(heads));
    const pontoons=visible=>terrain.waitForFunction(visible=>{
      const bridge=window.testTerrainScene.getObjectByName('ChangshePontoons');
      return bridge?.isInstancedMesh && bridge.count>0 && bridge.visible===visible;
    },visible);
    await pontoons(true);
    const rivers=async()=>{
      for(const name of ['清潩水','浊潩水']){
        await terrain.locator('.battle-river-caption[data-river="'+name+'"]').waitFor({state:'visible',timeout:10000});
        assert.ok(await terrain.evaluate(name=>{
          let rendered=false;
          window.testTerrainScene.traverseVisible(mesh=>{
            if(mesh.name==='ChangsheRiver:'+name && mesh.geometry?.attributes.position.count>2)rendered=true;
          });
          return rendered;
        },name),name+' must have visible river geometry');
      }
    };
    await rivers();
    const bridgeDistances=await terrain.evaluate(()=>{
      const scene=window.testTerrainScene, bridge=scene.getObjectByName('ChangshePontoons');
      const m=new THREE.Matrix4();bridge.getMatrixAt(3,m);
      const p=bridge.localToWorld(new THREE.Vector3().setFromMatrixPosition(m));
      return ['清潩水','浊潩水'].map(name=>{
        const mesh=scene.getObjectByName('ChangsheRiver:'+name), a=mesh.geometry.attributes.position;
        let closest=Infinity;
        for(let i=0;i<a.count;i++){
          const q=mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(a,i));
          closest=Math.min(closest,Math.hypot(q.x-p.x,q.z-p.z));
        }
        return closest;
      });
    });
    assert.ok(bridgeDistances[0]<1 && bridgeDistances[0]<bridgeDistances[1], 'Main pontoon lies on the Qing River');
    await capture(page,'river-check');
    for(const id of ['xu','wang'])assert.ok(travelDistance(before[id],crossed[id])>.01,id+' must move after the rout');
    for(const id of ['yue','han'])assert.ok(travelDistance(before[id],crossed[id])<.001,id+' must hold position during the crossing');
    await action(5).click();
    await journal.getByText(/龙纛抵达浮桥西端/).waitFor({state:'attached'});
    assert.ok(travelDistance(before.han,(await positions()).han)<.001,'Han stays in the city while the banner approaches');
    await journal.getByText(/宋军突围时，浮桥拆断/).waitFor({state:'attached'});
    await pontoons(false);
    await rivers();
    assert.ok(travelDistance(before.han,(await positions()).han)>.01,'Han leaves after the banner reaches Yue');
    assert.deepEqual(errors,[]);
    console.log('PASS river battle: Xu routs, Wang crosses, Yue holds, Han waits for the banner, and pause freezes the models.');
  }finally{await page.context().close();}
}

async function slowStartup(browser,base){
  let releaseBorders,releaseElevation,releaseImage;
  let imageRequested=false;
  const borders=new Promise(resolve=>{releaseBorders=resolve;});
  const elevation=new Promise(resolve=>{releaseElevation=resolve;});
  const image=new Promise(resolve=>{releaseImage=resolve;});
  const {page,errors}=await openBattle(browser,base,{width:1280,height:800},{
    async prepare(page){
      await page.route(/\/js\/atlas_snapshots\.js(?:\?|$)/,async route=>{await borders;await route.continue();});
      await page.route(/\/data\/context\.js(?:\?|$)/,async route=>{await elevation;await route.continue();});
      await page.route(/\/assets\/changshe-1128-base\.webp(?:\?|$)/,async route=>{
        imageRequested=true;
        await image;
        await route.abort().catch(()=>{});
      });
    },
  });
  try{
    await page.locator('#intro-close').click();
    await page.waitForFunction(()=>{
      const image=document.getElementById('battle-map-preview');
      return !image.hidden&&image.naturalWidth>0&&image.src.includes('1128-near.webp');
    });
    await capture(page,'慢网-预览');
    const atlas=page.frameLocator('#national-atlas');
    await atlas.locator('#atlas-svg.is-awaiting-snapshot').waitFor({state:'attached',timeout:30000});
    releaseBorders();
    await page.getByText('可先操作平面地图 · 3D 地形正在加载',{exact:true}).waitFor({timeout:30000});
    assert.equal(await page.locator('#battle-map-preview').isVisible(),false);
    await atlas.locator('.changshe-towns button').filter({hasText:'长社'}).click();
    await page.locator('#situation-front-1').waitFor({timeout:10000});
    await page.locator('#situation-close').click();
    await capture(page,'慢网-平面可操作');
    releaseElevation();
    const {terrain}=await openTerrain(page);
    await waitForCity(terrain,'长社',true);
    assert.equal(imageRequested,true,'the stalled pre-render was requested before the live 3D map appeared');
    assert.equal(await page.locator('#battle-map-status').isVisible(),false);
    assert.deepEqual(errors,[]);
    await capture(page,'慢网-3D');
    console.log('PASS slow startup: preview first, working flat map while DEM is pending, then the rendered 3D battle.');
  }finally{
    releaseBorders();
    releaseElevation();
    releaseImage();
    await page.context().close();
  }
}

async function introWheel(browser,base,flat){
  const {page,errors}=await openBattle(browser,base,{width:1514,height:850});
  try{
    const geographic=await (await page.locator('#national-atlas').elementHandle()).contentFrame();
    const terrain=flat?null:(await openTerrain(page)).terrain;
    if(flat)await page.getByRole('button',{name:'重试 3D',exact:true}).waitFor({timeout:90000});
    const widthKm=()=>geographic.evaluate(()=>{
      const app=window.atlasApp, r=app.svg.getBoundingClientRect();
      return Math.max(app.camera.w,app.camera.h*r.width/r.height)*111.31949/app.projector.scale;
    });
    const dot=flat?geographic.locator('.changshe-town-dot[data-town="changshe"]'):
      terrain.locator('.battle-city-dot[data-city="长社"]');
    await dot.waitFor();
    const r=await dot.boundingBox();
    await page.mouse.move(r.x+r.width/2,r.y+r.height/2);
    const before=await widthKm();
    for(let i=0;i<26;i++){
      await page.mouse.wheel(0,-170);
      await page.waitForTimeout(100);
    }
    // The embedded terrain reports its settled camera asynchronously after wheel input.
    const until=Date.now()+20000;
    while(await widthKm()>=100 && Date.now()<until)await page.waitForTimeout(200);
    const after=await widthKm();
    console.log('Intro wheel '+(flat?'flat':'3D')+' width (km): '+before.toFixed(1)+' -> '+after.toFixed(1));
    assert.ok(after<100,'Opening map wheel should reach a close city view');
    await checkScale(geographic,true);
    if(terrain){
      await waitForCity(terrain,'长社',true);
      await terrain.waitForFunction(()=>{
        const scene=window.testTerrainScene, camera=window.testTerrainCamera;
        function inView(mesh){
          if(!mesh)return false;
          for(let node=mesh;node;node=node.parent)if(!node.visible)return false;
          const m=new THREE.Matrix4(),v=new THREE.Vector3();
          mesh.getMatrixAt(0,m);
          v.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld).project(camera);
          return Math.abs(v.x)<1 && Math.abs(v.y)<1 && Math.abs(v.z)<1;
        }
        return inView(scene.getObjectByName('ChangsheCity:长社')?.getObjectByName('city-walls')) &&
          inView(scene.getObjectByName('ChangsheArmy:han')?.getObjectByName('cast-heads'));
      },null,{timeout:5000});
    }
    await capture(page,flat?'开场滚轮-平面':'开场滚轮-城池');
    assert.ok(await page.locator('#situation-intro').isVisible());
    assert.deepEqual(errors,[]);
  }finally{await page.context().close();}
}

async function main(){
  const {chromium}=loadPlaywright();
  const base=terrainTestUrl();
  const executablePath=process.env.TERRAIN_TEST_CHROME ||
    (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
  const args=process.argv.includes('--software')?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[];
  const browser=await chromium.launch({executablePath,args});
  try{
    await slowStartup(browser,base);
    if(!process.argv.includes('--startup-only')){await introWheel(browser,base,false);await desktop(browser,base);await riverBattle(browser,base);await mobile(browser,base,false);}
  }finally{await browser.close();}
  const flat=await chromium.launch({executablePath,args:['--disable-webgl']});
  try{if(!process.argv.includes('--startup-only'))await introWheel(flat,base,true);await mobile(flat,base,true);await followStory(flat,base);}finally{await flat.close();}
}

if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={desktop,mobile,followStory,riverBattle,introWheel};
