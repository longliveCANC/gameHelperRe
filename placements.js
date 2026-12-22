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
  async function scan(work){
    if(!slots.length)return work();
    const event=ctx.eventTypes.WORLDINFO_ENTRIES_LOADED;
    ctx.eventSource.on(event,add);
    try{return await work()}finally{ctx.eventSource.removeListener(event,add)}
  }
  function replace(messages){
    const found=new Set();
    for(const message of messages){
      if(typeof message.content!=='string')continue;
      for(const {marker,content} of slots){
        if(!message.content.includes(marker))continue;
        found.add(marker);
        message.content=message.content.replaceAll(marker,()=>content);
      }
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
