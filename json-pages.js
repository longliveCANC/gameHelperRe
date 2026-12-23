// Shared by the file adapters. Work on the JSON stream, never on game fields.
// Offsets count JS string units. Each fragment is itself JSON-encoded on disk,
// so even a surrogate pair crossing a page boundary round-trips losslessly.
const format='airp-pages/1';
export const pageSize=64*1024;
// The logical document is a JSON object. A physical envelope is always an array.
export const paged=value=>Array.isArray(value)&&value[0]===format;
export function pageKeys(head){
  if(Array.isArray(head)&&!paged(head))throw Error('存档分块格式不受支持');
  if(!paged(head))return [];
  const keys=[];
  if(!Array.isArray(head[1]))throw Error('存档分块目录损坏');
  for(const ref of head[1]){
    if(typeof ref==='string')continue;
    if(!Array.isArray(ref)||ref.length!==2||typeof ref[0]!=='string'||!/^[a-f0-9]{32}$/.test(ref[0])||
      !Number.isSafeInteger(ref[1])||ref[1]<1)throw Error('存档分块目录损坏');
    keys.push(ref[0]);
  }
  if(new Set(keys).size!==keys.length)throw Error('存档分块目录损坏');
  return keys;
}

// getRandomValues also works on a plain HTTP LAN. Every new page has a fresh name.
function token(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
}
function validate(head,pages){
  if(!paged(head))return;
  for(const ref of head[1]){
    if(typeof ref==='string')continue;
    const [key,length]=ref,page=pages.get(key);
    if(page?.key!==key||typeof page.text!=='string'||page.text.length!==length)
      throw Error('存档分块缺失或损坏，请检查备份');
  }
}
export function unpackPages(head,pages){
  if(!paged(head))return head;
  validate(head,pages);
  const text=head[1].map(ref=>typeof ref==='string'?ref:pages.get(ref[0]).text).join('');
  return JSON.parse(text);
}

// Retain complete, equal pages in sequence. After an insertion or edit, look
// ahead locally to realign with the old stream. A miss only costs more writes.
export function planPages(value,previous,pages){
  const size=pageSize,step=size/8;
  const text=JSON.stringify(value),parts=[],added=[],removed=[];
  const old=pageKeys(previous);
  validate(previous,pages);
  if(text.length<=size)return {head:value,text,added,removed:old};
  let cursor=0,inline=0,missed=0;
  function seal(length){
    const key=token();
    // Cached substrings must not pin an entire former document per turn.
    added.push({key,text:structuredClone(text.slice(cursor,cursor+length))});
    parts.push([key,length]);
    cursor+=length;
  }
  function gap(end){
    while(end-cursor>=size)seal(size);
    const rest=end-cursor;
    if(rest>=2*step||inline+rest>size)seal(rest);
    else if(rest){
      parts.push(text.slice(cursor,end));
      inline+=rest;
      cursor=end;
    }
    missed=0;
  }
  function locate(page){
    if(text.startsWith(page,cursor))return cursor;
    const start=cursor+Math.max(0,missed-size);
    const offset=text.slice(start,start+4*size).indexOf(page);
    return offset<0?-1:start+offset;
  }
  for(const key of old){
    const page=pages.get(key).text;
    const offset=locate(page);
    if(offset>=0){
      gap(offset);
      parts.push([key,page.length]);
      cursor+=page.length;
      continue;
    }
    removed.push(key);
    // A page straddling an append point would be rewritten forever. Split
    // off stable runs on either side once, leaving only short edits inline.
    let matched=false;
    for(let i=0;i+step<=page.length;i+=step){
      const pos=locate(page.slice(i,i+step));
      if(pos<0)continue;
      gap(pos);
      let length=step;
      while(i+length+step<=page.length&&text.startsWith(page.slice(i+length,i+length+step),cursor+length))
        length+=step;
      seal(length);
      i+=length-step;
      matched=true;
    }
    if(!matched)missed+=page.length;
  }
  gap(text.length);
  return {head:[format,parts],text,added,removed};
}
