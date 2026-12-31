// Offsets are recorded by the composer, never inferred from player text.
// Split before applying regexes, which may change the length of any segment.
export function historyLayout({history,bounds,ranges=[],timing},apply){
  const {recent,action}=bounds;
  const source=history[0].content;
  function segment(from,to){
    const text=source.slice(from,to);
    const local=ranges.filter(r=>r.start>=from&&r.end<=to)
      .map(r=>({...r,start:r.start-from,end:r.end-from}));
    return local.length?apply(text,local):{content:text};
  }
  const rows=[];
  function add(key,raw){
    const rule=timing.historyRules[key];
    if(rule.mode!=='auto'||!raw.trim())return;
    const content=rule.content.replaceAll('{{内容}}',()=>raw.trim());
    if(timing.together&&rows.length)rows[0].content+='\n\n'+content;
    else rows.push({...rule,key,content});
  }
  add('storyMemory',source.slice(0,recent));
  if(timing.historyRules.recentStory.mode==='auto')add('recentStory',segment(recent,action).content);
  const current=segment(action,source.length);
  const direct=[],placements=[];
  for(const row of rows.sort((a,b)=>a.order-b.order)){
    if(['start','end','in_chat'].includes(row.position))direct.push(row);
    else placements.push(row);
  }
  return {
    current,placements,direct,
    scan:[...rows.map(r=>r.content),current.content].join('\n\n'),
    insert(messages,rows=direct){
      const slots=Array.from({length:messages.length+1},()=>[]);
      for(const {role,content,position,depth} of rows){
        const i=position==='start'?0:position==='end'?messages.length:Math.max(0,messages.length-depth);
        slots[i].push({role,content});
      }
      return slots.flatMap((slot,i)=>i<messages.length?[...slot,messages[i]]:slot);
    },
  };
}
