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
  // WI has already been sorted. Only real tavern entries belong in a preset's
  // activation snapshot, never AIRP text or its temporary ordering markers.
  function removeSlots(entries){
    for(let i=entries.length-1;i>=0;i--){
      const entry=entries[i];
      if(entry.world===world&&entry.content===slots[entry.uid]?.marker)entries.splice(i,1);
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
      eventSource.makeFirst(activated,removeSlots);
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
        eventSource.removeListener(activated,removeSlots);
      }
      if(meta.timedWorldInfo===temporary){
        if(previous===undefined)delete meta.timedWorldInfo;
        else meta.timedWorldInfo=previous;
      }
    }
  }
  const pattern=new RegExp(world+'-(\\d+)!','g');
  const placed=new Set();
  function remember({chat}){
    for(const message of chat??[]){
      const parts=Array.isArray(message.content)?message.content.map(p=>p.text):[message.content];
      for(const text of parts)if(typeof text==='string')
        for(const [,index] of text.matchAll(pattern))placed.add(slots[index]);
    }
  }
  function replace(messages,fill=slot=>slot.content){
    const found=new Set();
    function expand(text,message){
      return text.replace(pattern,(marker,index)=>{
        const slot=slots[index];
        if(slot?.marker!==marker)return marker;
        found.add(marker);
        return fill(slot,message);
      });
    }
    for(const message of messages){
      if(typeof message.content==='string')message.content=expand(message.content,message);
      else if(Array.isArray(message.content))for(const part of message.content)
        if(part.type==='text'&&typeof part.text==='string')part.text=expand(part.text,message);
    }
    const absent=slots.filter(s=>!found.has(s.marker)&&!placed.has(s));
    if(absent.length)throw Error('酒馆没有保留插入位置，请检查预设或锚点：'+absent.map(s=>s.outlet||s.position).join('、'));
    return [...placed].filter(s=>s&&!found.has(s.marker));
  }
  // Keep both views local. A late preset only receives the tavern view.
  // If it replaces the prompt, replay engine rows in the original WI order.
  function separate(prompt,expand){
    const messages=structuredClone(prompt),clean=structuredClone(prompt),anchors=new Map();
    const detached=replace(messages);
    replace(clean,(slot,message)=>{
      if(!anchors.has(message))anchors.set(message,[]);
      anchors.get(message).push(slot);
      return '';
    });
    if(expand)for(const group of [messages,clean])for(const m of group)m.content=expand(m.content);
    const tavern=clean.filter(m=>!anchors.has(m)||typeof m.content!=='string'||m.content.trim());
    function rebuild(processed){
      // Keep exact in-message anchors when a preset just adds or reorders messages.
      const result=[...processed],keys=processed.map(m=>JSON.stringify(m)),missing=new Set(detached);
      for(const [message,rows] of anchors){
        const index=keys.indexOf(JSON.stringify(message));
        if(index<0){
          for(const row of rows)missing.add(row);
        }else{
          keys[index]=null;
          result[index]=messages[clean.indexOf(message)];
        }
      }
      return insert(result,missing);
    }
    function insert(processed,missing){
      if(!missing.size)return processed;
      // A complete rewrite has no character/outlet anchors. Use the last
      // action as the boundary and retain configured roles and chat depths.
      const gaps=Array.from({length:processed.length+1},()=>[]);
      const action=processed.findLastIndex(m=>m.role==='user');
      for(const {position,role,depth,content} of missing){
        const index=position==='before'?0:position==='atDepth'?Math.max(0,processed.length-depth):
          action<0?processed.length:action;
        gaps[index].push({role,content:expand?expand(content):content});
      }
      return gaps.flatMap((rows,i)=>i<processed.length?[...rows,processed[i]]:rows);
    }
    return {messages:insert(messages,new Set(detached)),tavern,rebuild};
  }
  const outlets=new Map();
  for(const s of slots.filter(s=>s.position==='outlet').sort((a,b)=>b.order-a.order)){
    if(!outlets.has(s.outlet))outlets.set(s.outlet,[]);
    outlets.get(s.outlet).push(s.marker);
  }
  return {scan,replace,remember,separate,outlets,isMarker:value=>value.includes(world),
    note:slots.some(s=>['ANTop','ANBottom'].includes(s.position))};
}
