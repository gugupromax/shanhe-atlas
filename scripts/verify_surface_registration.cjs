const assert=require('node:assert/strict');
const geometry=require('../viewport-geometry.js'),surface=require('../map-surface-material.js'),protocol=require('../fusion-protocol.js');
const coverage=[40,-10,165,70],detail=[100,20,125,50],frame=geometry.createFrame(coverage,true),rect=surface.uvRect(detail,coverage);
const eps=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
surface.uvRect(coverage,coverage).forEach((v,i)=>eps(v,[0,0,1,1][i]));
for(const lon of [100,111,125])for(const lat of [20,35,50]){
  const p=frame.toWorld(lon,lat),uv=[.5+p.x/frame.width,.5-p.z/frame.depth];
  const fromBase=[(uv[0]-rect[0])/rect[2],(uv[1]-rect[1])/rect[3]];
  eps(fromBase[0],(lon-detail[0])/(detail[2]-detail[0]));
  eps(fromBase[1],(geometry.mercatorY(lat)-geometry.mercatorY(detail[1]))/(geometry.mercatorY(detail[3])-geometry.mercatorY(detail[1])));
}
assert.ok(Math.abs(rect[1]-30/80)>.05,'Mercator registration must not use linear latitude');
const THREE=require('../vendor/three.min.js');
const textureSurface=surface.create(THREE);
const shader={uniforms:{},fragmentShader:'#include <map_fragment>'};
textureSurface.material.onBeforeCompile(shader);
const imageA={},imageB={},imageC={};
const tiles=[{image:imageA,bounds:[100,20,110,30]},{image:imageB,bounds:[110,20,120,30]}];
textureSurface.detailTiles(tiles,coverage);
const maps=shader.uniforms.atlasTileMaps.value;
assert.equal(shader.uniforms.atlasTileCount.value,2);
assert.deepEqual(shader.uniforms.atlasTileRects.value[1].toArray(),surface.uvRect(tiles[1].bounds,coverage));
const retained=maps[1];
let disposed=0;
maps[0].addEventListener('dispose',()=>disposed++);
textureSurface.detailTiles([tiles[1],{image:imageC,bounds:[120,20,130,30]}],coverage);
assert.equal(maps[0],retained,'overlapping tiles keep the uploaded texture');
assert.equal(disposed,1,'tiles leaving the view release their texture');
textureSurface.clearDetail();
assert.equal(shader.uniforms.atlasTileCount.value,0);
assert.ok(maps.every(t=>t===null));
const lowTextureBudget=surface.create(THREE,8);
assert.equal(lowTextureBudget.layeredSurfaces,true);
assert.equal(lowTextureBudget.tileLimit,2);
assert.equal(textureSurface.tileLimit,4);
assert.equal(surface.create(THREE,7).layeredSurfaces,false);
const ground=new THREE.Texture(),prefBase=new THREE.Texture(),prefDetail=new THREE.Texture(),rivers=new THREE.Texture();
const released=[];
for (const [name,texture] of [['ground',ground],['pref-base',prefBase],['pref-detail',prefDetail],['hydro',rivers]]) {
  texture.addEventListener('dispose',()=>released.push(name));
}
textureSurface.base(ground);
textureSurface.overlay('prefectures','base',prefBase,coverage,coverage);
textureSurface.overlay('prefectures','detail',prefDetail,detail,coverage);
textureSurface.overlay('hydro','base',rivers,coverage,coverage);
assert.deepEqual(shader.uniforms.atlasPrefecturesDetailRect.value.toArray(),rect);
assert.deepEqual(shader.uniforms.atlasHydroBaseRect.value.toArray(),[0,0,1,1]);
textureSurface.showOverlays({prefectures:true,hydro:false});
assert.equal(shader.uniforms.atlasPrefecturesVisible.value,1);
assert.equal(shader.uniforms.atlasHydroVisible.value,0);
textureSurface.showOverlays({prefectures:false,hydro:true});
assert.equal(shader.uniforms.atlasPrefecturesVisible.value,0);
assert.equal(shader.uniforms.atlasHydroVisible.value,1);
assert.equal(shader.uniforms.atlasPrefecturesDetail.value,prefDetail);
assert.equal(textureSurface.material.map,ground);
assert.deepEqual(released,[]);
textureSurface.clearOverlays();
assert.deepEqual(released.sort(),['hydro','pref-base','pref-detail']);
assert.equal(shader.uniforms.atlasPrefecturesDetail.value,null);
assert.equal(shader.uniforms.atlasHydroVisible.value,0);
assert.equal(textureSurface.material.map,ground);
let listener,received=0,overlay;const sent=[],parent={postMessage:packet=>sent.push(packet)};
const child=protocol.createChild({parent,addEventListener:(name,fn)=>listener=fn},{
  onState(){},onConfig(){},onSurface(){received++;},onOverlay(packet){overlay=packet;},
});
child.ready(4096,true);
assert.equal(sent[0].layeredSurfaces,true);
const good={channel:protocol.CHANNEL,type:'surface',sceneKey:'1080',renderId:1,quality:'base',url:'data:image/png;base64,AA==',bounds:coverage};
for(const patch of [{url:'https://example.com/map.png'},{quality:'script'},{bounds:[40,70,165,-10]},{bounds:[40,-10,165,Infinity]}])listener({source:parent,data:{...good,...patch}});
listener({source:{},data:good});assert.equal(received,0);
listener({source:parent,data:good});assert.equal(received,1);
const overlayPacket={...good,type:'surface-overlay',layer:'hydro'};
for(const patch of [{layer:'opaque'},{url:'https://example.com/map.png'},{bounds:[40,70,165,-10]}]){
  listener({source:parent,data:{...overlayPacket,...patch}});
}
assert.equal(overlay,undefined);
listener({source:parent,data:overlayPacket});
assert.equal(overlay.layer,'hydro');
assert.notEqual(overlay.bounds,coverage);
assert.equal(received,1);
console.log('PASS: full/detail textures and independently visible layers align to the Mercator terrain; invalid surface and overlay messages are rejected.');
