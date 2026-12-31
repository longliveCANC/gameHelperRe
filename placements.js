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
  // Keep the last complete tavern layout. Never guess a new position for
  // a removed outlet, example, author note, depth or character boundary.
  let intact;
  function missing(chat){
    const found=new Set();
    for(const message of chat){
      const parts=Array.isArray(message.content)?message.content.map(p=>p.text):[message.content];
      for(const text of parts)if(typeof text==='string')
        for(const [marker] of text.matchAll(pattern))found.add(marker);
    }
    return slots.filter(slot=>!found.has(slot.marker));
  }
  function remember({chat}){
    if(slots.length&&Array.isArray(chat)&&!missing(chat).length)intact=structuredClone(chat);
  }
  function replace(messages,fill=slot=>slot.content){
    const absent=missing(messages);
    if(absent.length)throw Error('酒馆没有保留插入位置，请检查预设或锚点：'+absent.map(s=>s.outlet||s.position).join('、'));
    for(const message of messages){
      const expand=text=>text.replace(pattern,(marker,index)=>
        slots[index]?.marker===marker?fill(slots[index],message):marker);
      if(typeof message.content==='string')message.content=expand(message.content);
      else if(Array.isArray(message.content))for(const part of message.content)
        if(part.type==='text'&&typeof part.text==='string')part.text=expand(part.text);
    }
  }
  function separate(prompt,expand){
    const source=intact&&missing(prompt).length?intact:prompt;
    const messages=structuredClone(source),clean=structuredClone(source),anchors=new Set();
    replace(messages);
    replace(clean,(_,message)=>{anchors.add(message);return ''});
    if(expand)for(const group of [messages,clean])for(const m of group)m.content=expand(m.content);
    const tavern=clean.filter(m=>!anchors.has(m)||typeof m.content!=='string'||m.content.trim());
    function rebuild(processed){
      // Only restore the exact carrier, with its original role and inline
      // boundaries. A missing or ambiguous carrier invalidates the rewrite.
      const result=[...processed],keys=processed.map(m=>JSON.stringify(m));
      for(const message of anchors){
        const key=JSON.stringify(message);
        const index=keys.indexOf(key);
        if(!tavern.includes(message)||index<0||keys.lastIndexOf(key)!==index||
          clean.some(m=>m!==message&&JSON.stringify(m)===key))return null;
        result[index]=messages[clean.indexOf(message)];
      }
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
