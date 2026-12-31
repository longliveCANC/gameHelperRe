// Use transient markers in the real WI sorter. Engine text never enters recursive scans or regexes.
export function worldSlots(ctx,placements,{template,positions,roles}){
  const world='gameHelper-'+crypto.getRandomValues(new Uint32Array(4)).join('-');
  const slots=placements.map((row,i)=>({...row,marker:world+'-'+i+'!',uid:i}));
  function add({globalLore}){
    for(const slot of slots){
      globalLore.push({...structuredClone(template),world,uid:slot.uid,content:slot.marker,constant:true,
        position:positions[slot.position],role:roles[slot.role.toUpperCase()],depth:slot.depth,
        order:slot.order,outletName:slot.outlet,excludeRecursion:true,preventRecursion:true,
        ignoreBudget:true,useProbability:false,disable:false});
    }
  }
  // SillyTavern has already assembled the prompt when it publishes this separate array.
  // Presets can snapshot it immediately and rebuild the request without using our messages.
  function exposeContent(entries){
    for(const [index,entry] of entries.entries()){
      if(entry.world!==world)continue;
      const slot=slots[entry.uid];
      if(slot&&entry.content===slot.marker)entries[index]={...entry,content:slot.content};
    }
  }
  async function scan(work,isCurrent=()=>true){
    const {eventSource,eventTypes}=ctx;
    const {WORLDINFO_ENTRIES_LOADED:loaded,WORLD_INFO_ACTIVATED:activated}=eventTypes;
    // A listener may load lore again while handling this event. Claim the outer
    // payload before other listeners run, but add our markers after they finish.
    let target;
    function claim(data){
      if(!target&&isCurrent())target=data;
    }
    function insert(data){
      if(data!==target||!isCurrent())return;
      detach();
      add(data);
      eventSource.makeFirst(activated,exposeContent);
    }
    function detach(){
      eventSource.removeListener(loaded,claim);
      eventSource.removeListener(loaded,insert);
    }
    // A real WI scan emits WORLD_INFO_ACTIVATED and updates timers on the open chat.
    // AIRP has its own history, so neither read nor advance that chat's timers.
    const meta=ctx.chatMetadata;
    const previous=meta.timedWorldInfo;
    const temporary=meta.timedWorldInfo={};
    try{
      if(slots.length){
        eventSource.makeFirst(loaded,claim);
        eventSource.on(loaded,insert);
      }
      return await work();
    }finally{
      if(slots.length){
        detach();
        eventSource.removeListener(activated,exposeContent);
      }
      if(meta.timedWorldInfo===temporary){
        if(previous===undefined)delete meta.timedWorldInfo;
        else meta.timedWorldInfo=previous;
      }
    }
  }
  function replace(messages){
    const found=new Set();
    function expand(text){
      for(const {marker,content} of slots){
        if(!text.includes(marker))continue;
        found.add(marker);
        text=text.replaceAll(marker,()=>content);
      }
      return text;
    }
    for(const message of messages){
      if(typeof message.content==='string')message.content=expand(message.content);
      else if(Array.isArray(message.content))for(const part of message.content)
        if(part.type==='text'&&typeof part.text==='string')part.text=expand(part.text);
    }
    const missing=slots.filter(s=>!found.has(s.marker));
    if(missing.length)throw Error('酒馆没有保留插入位置，请检查预设或锚点：'+missing.map(s=>s.outlet||s.position).join('、'));
  }
  const outlets=new Map();
  for(const s of slots.filter(s=>s.position==='outlet').sort((a,b)=>b.order-a.order)){
    if(!outlets.has(s.outlet))outlets.set(s.outlet,[]);
    outlets.get(s.outlet).push(s.marker);
  }
  return {scan,replace,outlets,isMarker:value=>value.includes(world),
    note:slots.some(s=>['ANTop','ANBottom'].includes(s.position))};
}
