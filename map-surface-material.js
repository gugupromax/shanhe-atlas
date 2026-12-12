/* Mercator registration of the original atlas artwork on the measured terrain. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.JiangshanSurfaceMaterial=api;})(typeof window!=='undefined'?window:this,function(){
  'use strict';
  const y=lat=>Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
  function uvRect(bounds,coverage){
    const [w,s,e,n]=bounds,[cw,cs,ce,cn]=coverage,depth=y(cn)-y(cs);
    return [(w-cw)/(ce-cw),(y(s)-y(cs))/depth,(e-w)/(ce-cw),(y(n)-y(s))/depth];
  }
  const overlayLayers=['prefectures','hydro'];
  const overlayUniforms={prefectures:'atlasPrefectures',hydro:'atlasHydro'};
  function create(THREE,maxTextures=16){
    const material=new THREE.MeshLambertMaterial({color:0xffffff,side:THREE.DoubleSide});
    const layeredSurfaces=maxTextures>=8;
    const tileLimit=layeredSurfaces&&maxTextures<10?2:4;
    const tiles=new Map();
    const uniforms={
      atlasDetail:{value:null},atlasDetailRect:{value:new THREE.Vector4(0,0,1,1)},atlasDetailReady:{value:0},
      atlasTileMaps:{value:Array(tileLimit).fill(null)},
      atlasTileRects:{value:Array.from({length:tileLimit},()=>new THREE.Vector4(0,0,1,1))},
      atlasTileCount:{value:0}
    };
    const overlayDeclarations=[];
    const overlayShader=[];
    if(layeredSurfaces)for(const layer of overlayLayers){
      const name=overlayUniforms[layer];
      uniforms[name+'Visible']={value:0};
      overlayDeclarations.push(`uniform float ${name}Visible;`);
      const samples=['Detail','Base'].map(quality=>{
        const slot=name+quality;
        uniforms[slot]={value:null};
        uniforms[slot+'Rect']={value:new THREE.Vector4(0,0,0,0)};
        overlayDeclarations.push(`uniform sampler2D ${slot}; uniform vec4 ${slot}Rect;`);
        return `
          if(!found && ${slot}Rect.z>0.0){
            vec2 uv=(vMapUv-${slot}Rect.xy)/${slot}Rect.zw;
            if(all(greaterThanEqual(uv,vec2(0.0))) && all(lessThanEqual(uv,vec2(1.0)))){
              ink=texture2D(${slot},uv);
              found=true;
            }
          }
        `;
      });
      overlayShader.push(`
        if(${name}Visible>0.5){
          vec4 ink=vec4(0.0);
          bool found=false;
          ${samples.join('\n')}
          atlasColor.rgb=mix(atlasColor.rgb,ink.rgb,ink.a);
        }
      `);
    }
    let detail=null;
    const tileShader=Array.from({length:tileLimit},(_,slot)=>
      'if (!matched && atlasTileCount > '+slot+'.0) {'+
      ' vec4 rect = atlasTileRects['+slot+'];'+
      ' vec2 tileUv = (vMapUv - rect.xy) / rect.zw;'+
      ' if (all(greaterThanEqual(tileUv, vec2(0.0))) && all(lessThanEqual(tileUv, vec2(1.0)))) {'+
      ' atlasColor = texture2D(atlasTileMaps['+slot+'], tileUv); matched = true; } }'
    ).join('\n');
    material.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms);
      shader.fragmentShader=
        'uniform sampler2D atlasDetail;\nuniform vec4 atlasDetailRect;\nuniform float atlasDetailReady;\n'+
        `uniform sampler2D atlasTileMaps[${tileLimit}];\nuniform vec4 atlasTileRects[${tileLimit}];\nuniform float atlasTileCount;\n`+
        overlayDeclarations.join('\n')+'\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',
        '#ifdef USE_MAP\nvec4 atlasColor=texture2D(map,vMapUv);\n'+
        'if(atlasTileCount>0.0){bool matched=false;\n'+tileShader+'\n}'+
        'else if(atlasDetailReady>0.5){vec2 atlasUV=(vMapUv-atlasDetailRect.xy)/atlasDetailRect.zw;'+
        'if(all(greaterThanEqual(atlasUV,vec2(0.0))) && all(lessThanEqual(atlasUV,vec2(1.0)))) atlasColor=texture2D(atlasDetail,atlasUV);}\n'+
        overlayShader.join('\n')+'\ndiffuseColor*=atlasColor;\n#endif');
    };
    material.customProgramCacheKey=()=> `original-atlas-surface-v3:${tileLimit}:${layeredSurfaces}`;
    function clearTiles(){
      for(const texture of tiles.values())texture.dispose();
      tiles.clear();
      uniforms.atlasTileMaps.value.fill(null);
      uniforms.atlasTileCount.value=0;
    }
    function clearDetail(){
      detail?.dispose();detail=null;
      uniforms.atlasDetail.value=null;uniforms.atlasDetailReady.value=0;
    }
    function clearOverlays(){
      if(!layeredSurfaces)return;
      for(const name of Object.values(overlayUniforms)){
        uniforms[name+'Visible'].value=0;
        for(const quality of ['Base','Detail']){
          const slot=name+quality;
          uniforms[slot].value?.dispose();
          uniforms[slot].value=null;
          uniforms[slot+'Rect'].value.set(0,0,0,0);
        }
      }
    }
    return {material,tileLimit,layeredSurfaces,
      base(texture){material.map?.dispose();material.map=texture;material.needsUpdate=true;},
      detail(texture,bounds,coverage){
        clearTiles();clearDetail();detail=texture;
        uniforms.atlasDetail.value=texture;uniforms.atlasDetailRect.value.fromArray(uvRect(bounds,coverage));
        uniforms.atlasDetailReady.value=1;
      },
      detailTiles(entries,coverage){
        clearDetail();
        const active=new Set(entries.map(tile=>tile.image));
        for(const [image,texture] of tiles)if(!active.has(image)){texture.dispose();tiles.delete(image);}
        uniforms.atlasTileMaps.value.fill(null);
        entries.forEach(({image,bounds},slot)=>{
          let texture=tiles.get(image);
          if(!texture){
            texture=new THREE.Texture(image);
            texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;
            tiles.set(image,texture);
          }
          uniforms.atlasTileMaps.value[slot]=texture;
          uniforms.atlasTileRects.value[slot].fromArray(uvRect(bounds,coverage));
        });
        uniforms.atlasTileCount.value=entries.length;
      },
      overlay(layer,quality,texture,bounds,coverage){
        const name=overlayUniforms[layer]+(quality==='base'?'Base':'Detail');
        uniforms[name].value?.dispose();
        uniforms[name].value=texture;
        uniforms[name+'Rect'].value.fromArray(uvRect(bounds,coverage));
      },
      showOverlays(layers){
        if(!layeredSurfaces)return;
        for(const layer of overlayLayers)uniforms[overlayUniforms[layer]+'Visible'].value=layers?.[layer]===true?1:0;
      },
      clearOverlays,
      clearDetail(){clearTiles();clearDetail();},
      dispose(){clearTiles();clearDetail();clearOverlays();}
    };
  }
  return {uvRect,create};
});
