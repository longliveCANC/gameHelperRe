// Use transient markers in the real WI sorter. Engine text never enters recursive scans or regexes.
export function worldSlots(ctx,placements,{template,positions,roles}){
  const world='gameHelper-'+crypto.getRandomValues(new Uint32Array(4)).join('-');
  const slots=placements.map((row,i)=>({...row,marker:world+'-'+i+'!',uid:i}));
  function add({globalLore}){
    for(const slot of slots){
      globalLore.push({...structuredClone(template),world,uid:slot.uid,content:slot.marker,constant:true,
        position:positions[slot.position],role:roles[slot.role.toUpperCase()],
        // Presets may sort by depth before order. Only @D owns a depth override.
        ...slot.position==='atDepth'&&{depth:slot.depth},
        order:slot.order,outletName:slot.outlet,excludeRecursion:true,preventRecursion:true,
        ignoreBudget:true,useProbability:false,disable:false});
    }
  }
  // Presets can rebuild from either the activation array or the prompt.
  // Both must carry the same opaque positions until the final request.
  async function scan(work,isCurrent=()=>true){
    const {eventSource,eventTypes}=ctx;
    const {WORLDINFO_ENTRIES_LOADED:loaded,WORLD_INFO_ACTIVATED:activated}=eventTypes;
    // Native WI ignores depth outside @D. Give snapshot sorters the same
    // semantics for both sources without touching the original entries.
    function normalizeDepth(entries){
      if(!isCurrent()||!entries.some(e=>e.world===world))return;
      eventSource.removeListener(activated,normalizeDepth);
      for(const [i,entry] of entries.entries()){
        if(entry.position===positions.atDepth||entry.depth===template.depth)continue;
        entries[i]={...entry,depth:template.depth};
      }
    }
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
      if(activated)eventSource.makeFirst(activated,normalizeDepth);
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
      if(slots.length)detach();
      if(activated&&slots.length)eventSource.removeListener(activated,normalizeDepth);
      if(meta.timedWorldInfo===temporary){
        if(previous===undefined)delete meta.timedWorldInfo;
        else meta.timedWorldInfo=previous;
      }
    }
  }
  const pattern=new RegExp(world+'-(\\d+)!','g');
  // Keep the last complete tavern layout. Never guess a new position for
  // a removed outlet, example, author note, depth or character boundary.
  let intact;
  function* fields(messages){
    for(const message of messages){
      if(typeof message.content==='string')yield [message,'content'];
      else if(Array.isArray(message.content))for(const part of message.content)
        if(part.type==='text'&&typeof part.text==='string')yield [part,'text'];
      for(const call of message.tool_calls??[])
        if(typeof call.function?.arguments==='string')yield [call.function,'arguments'];
    }
  }
  function missing(chat){
    const found=new Set();
    for(const [obj,key] of fields(chat))
      for(const [marker] of obj[key].matchAll(pattern))found.add(marker);
    return slots.filter(slot=>!found.has(slot.marker));
  }
  function remember({chat}){
    if(slots.length&&Array.isArray(chat)&&!missing(chat).length)intact=structuredClone(chat);
  }
  function replace(messages,expand){
    const absent=missing(messages);
    if(absent.length)throw Error('酒馆没有保留插入位置，请检查预设或锚点：'+absent.map(s=>s.outlet||s.position).join('、'));
    for(const [obj,key] of fields(messages)){
      const text=obj[key];
      if(!text.includes(world))continue;
      // A script can serialize its own tool results. Escape only the inserted
      // value so the script's JSON structure and formatting stay intact.
      let json=false;
      try{JSON.parse(text);json=true}catch{/* ordinary prompt text */}
      obj[key]=text.replace(pattern,(marker,index)=>{
        const slot=slots[index];
        if(slot?.marker!==marker)return marker;
        const value=expand?expand(slot.content):slot.content;
        return json?JSON.stringify(value).slice(1,-1):value;
      });
    }
  }
  function separate(prompt,expand){
    const tavern=structuredClone(intact&&missing(prompt).length?intact:prompt);
    if(expand)for(const m of tavern)m.content=expand(m.content);
    const messages=structuredClone(tavern);
    replace(messages,expand);
    function rebuild(processed){
      if(missing(processed).length)return null;
      const result=structuredClone(processed);
      replace(result,expand);
      return result;
    }
    return {messages,tavern,rebuild};
  }
  const outlets=new Map();
  for(const s of slots.filter(s=>s.position==='outlet').sort((a,b)=>b.order-a.order)){
    if(!outlets.has(s.outlet))outlets.set(s.outlet,[]);
    outlets.get(s.outlet).push(s.marker);
  }
  return {scan,replace,remember,separate,outlets,isMarker:value=>value.includes(world),
    note:slots.some(s=>['ANTop','ANBottom'].includes(s.position))};
}
