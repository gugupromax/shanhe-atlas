(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.JiangshanFusion=api;})(typeof window!=='undefined'?window:this,function(){
  'use strict';
  const CHANNEL='jiangshan-fusion';
  const overlayLayers=['prefectures','hydro'];
  const validCoord=c=>Array.isArray(c)&&c.length>=2&&Number.isFinite(c[0])&&Number.isFinite(c[1])&&Math.abs(c[0])<=180&&Math.abs(c[1])<=85;
  function validateHighlight(value){
    if(!value)return null;
    if(validCoord(value.point))return {point:value.point.slice(0,2)};
    let points=0;
    const validLines=(lines,min)=>Array.isArray(lines)&&lines.length>0&&lines.every(line=>
      Array.isArray(line)&&line.length>=min&&(points+=line.length)<=50000&&line.every(validCoord));
    if(validLines(value.segments,2))return {segments:value.segments};
    const shape=value.shape;
    if(shape?.type==='Polygon'&&validLines(shape.coordinates,4))return {shape};
    if(shape?.type==='MultiPolygon'&&Array.isArray(shape.coordinates)&&shape.coordinates.length&&
      shape.coordinates.every(polygon=>validLines(polygon,4)))return {shape};
    return null;
  }
  const adminLabelKinds = new Set(['polity','circuit','capital','prefecture','county','route','water','reference']);
  const passLabelKinds = new Set(['pass']);
  function validateScreenLabels(labels, kinds, limit) {
    if (!Array.isArray(labels)) return [];
    return labels.slice(0, limit).filter(label => label && kinds.has(label.kind) &&
      typeof label.name === 'string' && label.name.trim() && validCoord(label.coord) &&
      Number.isFinite(label.opacity) && label.opacity > 0 && label.opacity <= 1)
      .map(({kind, name, coord, opacity, pickName, areaKey}) => ({
        kind, name: name.slice(0, 200), coord: coord.slice(0, 2), opacity,
        pickName: ['capital','prefecture','county','pass'].includes(kind) && typeof pickName === 'string'
          ? pickName.slice(0, 200) : '',
        ...((kind === 'prefecture' || kind === 'county') && typeof areaKey === 'string' && areaKey.length <= 240
          ? {areaKey} : {}),
      }));
  }
  function validateState(value){
    if(!value||!Number.isInteger(value.year)||value.year===0||value.year<-403||value.year>3000||!validCoord(value.center)||!Number.isFinite(value.widthKm)||value.widthKm<.01||value.widthKm>200000)return null;
    const locations=(Array.isArray(value.locations)?value.locations:[]).slice(0,1500)
      .filter(p=>p&&validCoord(p.coord)&&typeof p.name==='string').map(p=>({
        name:p.name.slice(0,200),coord:[p.coord[0],p.coord[1]],
        kind:['city','journey','selected','event','battle'].includes(p.kind)?p.kind:'city',
        ...(p.kind==='battle'&&typeof p.caption==='string'?{caption:p.caption.slice(0,80)}:{}),
        year:Number.isInteger(p.year)?p.year:undefined,index:Number.isInteger(p.index)?p.index:undefined,
        trackIdx:Number.isInteger(p.trackIdx)?p.trackIdx:undefined,tint:typeof p.tint==='string'?p.tint:undefined,
      }));
    const sel=value.selection||{},selection={personKey:typeof sel.personKey==='string'?sel.personKey.slice(0,300):'',personTitle:typeof sel.personTitle==='string'?sel.personTitle.slice(0,200):'',stopIndex:Number.isInteger(sel.stopIndex)?sel.stopIndex:-1,traceCoord:validCoord(sel.traceCoord)?sel.traceCoord.slice(0,2):null};
    const tileTier=value.year===741&&['far','mid','near'].includes(value.tileTier)?value.tileTier:null;
    const bounds=value.tileBounds;
    const tileBounds=tileTier&&Array.isArray(bounds)&&bounds.length===4&&bounds.every(Number.isFinite)&&
      bounds[0]>=40&&bounds[1]>=-10&&bounds[2]<=165&&bounds[3]<=70&&bounds[0]<bounds[2]&&bounds[1]<bounds[3]?bounds.slice():null;
    const areaHighlight=tileTier||validCoord(value.areaHighlight?.point)||(value.year===741&&value.areaHighlight?.segments)?validateHighlight(value.areaHighlight):null;
    const areaHighlightId=areaHighlight&&Number.isSafeInteger(value.areaHighlightId)?value.areaHighlightId:0;
    return {active:value.active===true,reason:value.reason||'controller',sceneKey:typeof value.sceneKey==='string'?value.sceneKey:'',seq:Number.isInteger(value.seq)?value.seq:0,year:value.year,center:value.center.slice(0,2),widthKm:value.widthKm,locations,selection,adminLabels:validateScreenLabels(value.adminLabels,adminLabelKinds,6000),passLabels:validateScreenLabels(value.passLabels,passLabelKinds,100),tileTier,tileBounds,areaHighlight,areaHighlightId,layers:value.layers||{},layered:value.layered===true};
  }
  function createChild(root,handlers){
    let latest=null,lastSeq=-1,ready=false;
    function send(type,data={}){if(root.parent!==root)root.parent.postMessage({channel:CHANNEL,type,...data},'*');}
    root.addEventListener('message',event=>{
      const message=event.data;if(event.source!==root.parent||root.parent===root||!message||message.channel!==CHANNEL)return;
      if(message.type==='state'){
        const state=validateState(message);if(!state||state.seq<lastSeq)return;
        lastSeq=state.seq;latest=state;handlers.onState(state);
      }else if(message.type==='surface'||message.type==='surface-overlay'){
        const isOverlay=message.type==='surface-overlay';
        const handler=isOverlay?handlers.onOverlay:handlers.onSurface;
        const bitmap=typeof root.ImageBitmap==='function'&&message.bitmap instanceof root.ImageBitmap ? message.bitmap : null;
        const validImage=bitmap ? bitmap.width>0&&bitmap.height>0&&bitmap.width<=4096&&bitmap.height<=4096 :
          typeof message.url==='string'&&message.url.startsWith('data:image/png;base64,')&&message.url.length<=64000000;
        const bounds=message.bounds;
        if(typeof handler!=='function'||(isOverlay&&!overlayLayers.includes(message.layer))||
          !validImage||typeof message.sceneKey!=='string'||!Number.isInteger(message.renderId)||
          !['base','detail'].includes(message.quality)||!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||
          bounds[0]>=bounds[2]||bounds[1]>=bounds[3]||bounds[0]<-180||bounds[2]>180||bounds[1]<-85||bounds[3]>85) {
          bitmap?.close();
          return;
        }
        handler({sceneKey:message.sceneKey,renderId:message.renderId,quality:message.quality,
          ...(isOverlay?{layer:message.layer}:{}),...(bitmap?{bitmap}:{url:message.url}),bounds:bounds.slice()});
      }else if(message.type==='surface-error' && typeof handlers.onSurfaceError==='function'){
        if(typeof message.sceneKey==='string')handlers.onSurfaceError(message.sceneKey);
      }else if(message.type==='battle-armies'){
        if(Number.isFinite(message.time)&&Array.isArray(message.events)&&Array.isArray(message.units)&&message.units.length<=128&&
          message.units.every(unit=>unit&&typeof unit.id==='string'&&Number.isFinite(unit.lon)&&Number.isFinite(unit.lat))){
          handlers.onBattleArmies?.(message);
        }
      }else if(message.type==='battle-cast'){
        const progress=message.progress===undefined?0:message.progress;
        if(['siege','journey','yanling','reinforcing','joined','relieved','aftermath'].includes(message.stage)&&
          Number.isFinite(progress)&&progress>=0&&progress<=1)handlers.onBattleCast?.(message.stage,progress,message.follow===true);
      }else if(message.type==='config'){
        const config={};if(['map','relief','top','east'].includes(message.view))config.view=message.view;
        if(Number.isFinite(message.exaggeration)&&message.exaggeration>=1&&message.exaggeration<=120)config.exaggeration=message.exaggeration;
        handlers.onConfig(config);
      }
    });
    return {send,get latest(){return latest;},ready(maxTextureSize,layeredSurfaces=false){if(!ready){ready=true;send('ready',{surfaceBitmaps:typeof root.ImageBitmap==='function',baseDrawAck:true,maxTextureSize,layeredSurfaces});}},applied(seq,year,supported=true){send('applied',{seq,year,supported});}};
  }
  return {CHANNEL,validCoord,validateState,createChild};
});
