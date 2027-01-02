import {displayName} from './project-name.js';
import {pluginId} from './environment.js';
import {paged,pageKeys,planPages,unpackPages} from './json-pages.js';
const prefix=pluginId+'-';
// SillyTavern resolves both endpoints inside the signed-in user's user/files folder.
// The frame supplies IDs only. It cannot choose paths, request headers or destinations.
const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
const index=prefix+'index.json';
const catalog=prefix+'catalog.json';
const catalogVersion=3;
const recent=prefix+'latest.json';
const updated=save=>save._webUpdated??save.created??0;
const filename=id=>prefix+id+'.json';
const fragment=(id,key)=>prefix+'page-'+id+'-'+key+'.json';
const pageConcurrency=4;
async function batch(items,work){
  // Drain in-flight transfers before any rollback.
  let cursor=0,failure;
  async function worker(){
    while(!failure&&cursor<items.length){
      try{await work(items[cursor++])}catch(error){failure=error}
    }
  }
  await Promise.all(Array.from({length:Math.min(pageConcurrency,items.length)},worker));
  if(failure)throw failure;
}

// The standalone extension mirrors backend/saves/summary.js without importing engine files.
function saveSummary({floors,config={}}){
  const reply=floors.findLast(f=>typeof f?.reply==='string'&&f.reply.trim())?.reply??'';
  const excerpt=reply.split(/\r?\n/).map(p=>p.trim()).filter(Boolean).slice(0,2).join('\n');
  // Keep switches only. Preset text, provider settings and nested data stay in the save.
  const mods=Object.fromEntries(Object.entries(config._mods??{}).filter(([,v])=>typeof v==='boolean'||v===null));
  mods.choicesEnabled=config.choicesEnabled;
  return {excerpt,mods};
}

// Keep only the two preview lists and their selections. Read image status when the row opens.
function saveCard(save,bytes){
  const {id,config={},floors,created,title}=save;
  if(!Array.isArray(floors))throw Error('存档楼层 floors 缺失或格式错误');
  const current=save.worlds?.当前;
  const state=(current==null?save.state:save.state?.[current])??{};
  const player=config.playerName;
  const character=player||Object.keys(state.profile??{}).find(name=>state.profile[name]?.类型==='角色');
  const environment=character&&state.live?.[character]?.所处环境;
  const place=environment?environment.位置:state.live?.当前位置;
  const imageChoices={};
  function assets(refs){
    const ids=Array.isArray(refs)?refs.map(v=>v?.asset).filter(valid):valid(refs)?[refs]:[];
    if(ids.length>1&&config._imageChoices){
      const versions=new Set(ids);
      for(const id of versions){
        const choice=config._imageChoices[id];
        if(versions.has(choice))imageChoices[id]=choice;
      }
    }
    return ids;
  }
  return {id,created,updated:updated(save),title,player,character,place,clock:state.live?.时钟,
    ...save.party&&{partyId:save.party.id},cardName:save._tavernCard?.name,dlc:config.dlc,turns:floors.length,
    dataMode:config.stateMode==='clock_only'?'minimal':config.ledgerMode,
    ...saveSummary(save),bytes:bytes??new Blob([JSON.stringify(save)]).size,
    sceneAssets:assets(config._backgrounds?.[place]),portraitAssets:assets(config._portraits?.[character]),imageChoices};
}

function encode(value){
  const bytes=value instanceof Uint8Array?value:new TextEncoder().encode(JSON.stringify(value));
  if(bytes.toBase64)return bytes.toBase64();
  // Older browsers have btoa but no typed-array Base64 support.
  const chunks=[],block=8192;
  for(let i=0;i<bytes.length;i+=block)chunks.push(String.fromCharCode(...bytes.subarray(i,i+block)));
  return btoa(chunks.join(''));
}

// Store compressed originals as separate files. Never trust a caller-supplied MIME type or path.
async function imageType(blob){
  const b=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
  if(String.fromCharCode(...b.slice(0,8))==='\x89PNG\r\n\x1a\n')return 'image/png';
  if(String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8))==='WEBP')return 'image/webp';
}

export function tavernFileIO(headers,request){
  async function load(name){
    const res=await request('/user/files/'+name,{cache:'no-store',redirect:'error'});
    if(res.status===404)return;
    if(!res.ok)throw Error('读取酒馆文件失败 HTTP '+res.status);
    return res.json();
  }
  async function upload(name,value){
    const res=await request('/api/files/upload',{method:'POST',headers:headers(),redirect:'error',
      body:JSON.stringify({name,data:encode(value)})});
    if(!res.ok)throw Error('写入酒馆文件失败 HTTP '+res.status);
    const {path}=await res.json();
    if(path!=='user/files/'+name&&path!=='/user/files/'+name)throw Error('酒馆未确认存档路径');
  }
  return {load,upload};
}

export function tavernFiles(headers,{request=fetch,locks=navigator.locks}={}){
  // Web Locks are unavailable over plain HTTP on a LAN. Serialize writes within this opener.
  let queue=Promise.resolve();
  function exclusive(work){
    if(locks)return locks.request(pluginId+':files',work);
    const task=queue.then(work);
    queue=task.catch(()=>{});
    return task;
  }
  const {load,upload}=tavernFileIO(headers,request);
  async function ids(){
    const data=await load(index);
    if(data===undefined)return [];
    if(!Array.isArray(data)||!data.every(valid))throw Error('酒馆存档目录损坏，请检查 '+index);
    return [...new Set(data)];
  }
  let cache;
  async function open(id){
    const head=await load(filename(id));
    const meta=paged(head)?head[2]:head;
    if(head!==undefined&&(meta?.id!==id||(!paged(head)&&!Array.isArray(head.floors))))
      throw Error('酒馆存档与文件名不符');
    return {head,meta};
  }
  async function fragments(id,head){
    const pages=new Map(),keys=pageKeys(head);
    await batch(keys,async key=>{
      const cached=cache?.id===id&&cache.pages.get(key);
      const page=cached||await load(fragment(id,key));
      if(page?.key!==key||typeof page.text!=='string')throw Error('存档分块缺失或损坏，请检查备份');
      pages.set(key,page);
    });
    return pages;
  }
  async function read(id,previous){
    const {head,meta}=await open(id);
    if(!head)return;
    if(previous!=null&&previous===meta._webUpdated)return true;
    const pages=await fragments(id,head);
    const save=unpackPages(head,pages);
    if(save?.id!==id||!Array.isArray(save.floors)||save._webUpdated!==meta._webUpdated)
      throw Error('酒馆存档与文件名或版本不符');
    cache={id,pages};
    return save;
  }
  async function readCard(id){
    const {head,meta}=await open(id);
    if(!head)return;
    if(!paged(head))return saveCard(head);
    if(meta.catalogVersion===catalogVersion&&meta.card?.id===id&&meta.card.updated===updated(meta))
      return meta.card;
    return saveCard(await read(id));
  }
  async function unlink(name,optional=false){
    const res=await request('/api/files/delete',{method:'POST',headers:headers(),redirect:'error',
      body:JSON.stringify({path:'user/files/'+name})});
    if(!res.ok&&!(optional&&res.status===404))throw Error('删除酒馆存档失败 HTTP '+res.status);
  }
  async function discard(id,keys){
    await batch(keys,key=>unlink(fragment(id,key),true).catch(error=>console.warn('存档分块清理失败',error.message)));
  }
  // A small write-ahead list in latest survives interrupted transfers and device changes.
  // Refresh only changed rows, then acknowledge them after the derived file is durable.
  let lastCard;
  async function cards(){
    const [keys,pointer,saved]=await Promise.all([ids(),load(recent),load(catalog).catch(error=>{
      if(!(error instanceof SyntaxError))throw error;
    })]);
    const rows=saved?.version===catalogVersion&&Array.isArray(saved.items)?saved.items:null;
    const byId=new Map((rows??[]).filter(row=>valid(row?.id)&&row.mods&&Array.isArray(row.sceneAssets)&&Array.isArray(row.portraitAssets)).map(row=>[row.id,row]));
    const dirty=new Set(pointer?.dirty??[]);
    if(valid(pointer?.id)&&byId.get(pointer.id)?.updated!==pointer.updated)dirty.add(pointer.id);
    const items=[];
    let changed=!rows||rows.length!==keys.length;
    for(const [i,id] of keys.entries()){
      let row=byId.get(id);
      if(!row||dirty.has(id)){
        changed=true;
        if(id===pointer?.id&&lastCard?.id===id&&lastCard.updated===pointer.updated)row=lastCard;
        else{
          try{row=await readCard(id)}
          catch(error){
            items.push({id,number:i+1,readError:error.message,updated:0,created:0});
            continue;
          }
          if(!row)continue;
        }
      }
      items.push({...row,number:i+1});
    }
    if(changed&&!items.some(item=>item.readError)){
      try{
        await upload(catalog,{version:catalogVersion,items});
        if(pointer?.dirty)await upload(recent,{id:pointer.id,updated:pointer.updated});
      }catch{console.warn('存档列表索引将在下次打开时重试')}
    }
    return items;
  }
  // Old installations have only the ID list. Keep a running maximum, never sort full saves.
  async function latest(includeSave){
    const pointer=await load(recent);
    if(valid(pointer?.id)&&Number.isFinite(pointer.updated)){
      if(!includeSave)return {id:pointer.id};
      const target=await read(pointer.id);
      if(target&&updated(target)===pointer.updated)return target;
    }
    let best;
    const items=[];
    for(const id of await ids()){
      const candidate=await readCard(id);
      if(!candidate)continue;
      items.push(candidate);
      if(!best||candidate.updated>best.updated)best=candidate;
    }
    if(!best)return null;
    try{
      await upload(catalog,{version:catalogVersion,items});
      await upload(recent,{id:best.id,updated:best.updated});
    }catch{console.warn('存档索引将在下次读取时重建')}
    return includeSave?read(best.id):{id:best.id};
  }
  // A bounded ring keeps the index small. A recycled slot can never return another request's body.
  async function journal(id,key,value,limit){
    const base=prefix+'requests-'+id;
    const index=base+'.json',detail=slot=>base+'-'+slot+'.json';
    const rows=await load(index)??[];
    if(!Array.isArray(rows)||!rows.every(r=>valid(r?.id)&&Number.isSafeInteger(r.slot)&&r.slot>=0))
      throw Error('请求索引损坏');
    if(value===undefined){
      if(key===undefined)return rows.map(({slot,...meta})=>meta);
      const row=rows.find(r=>r.id===key);
      if(!row)return;
      const log=await load(detail(row.slot));
      return log?.id===key?log:undefined;
    }
    if(!valid(value?.id)||!Number.isSafeInteger(limit)||limit<1)throw Error('无效的请求记录');
    const keep=rows.filter(r=>r.id!==value.id).slice(0,limit-1);
    const used=new Set(keep.map(row=>row.slot));
    let slot=0;
    while(used.has(slot))slot++;
    const {at,kind,model,stage,status,usage,error}=value;
    await upload(detail(slot),value);
    await upload(index,[{slot,id:value.id,at,kind,model,stage,status,usage,error},...keep]);
  }
  // Only this fixed account file is addressable. Merge individual keys under the same lock as saves.
  async function preferences(value,previous){
    const name=prefix+'preferences.json';
    const current=await load(name);
    if(current!==undefined&&(!current||typeof current!=='object'||Array.isArray(current)))throw Error('酒馆偏好文件损坏');
    if(value===undefined)return current??{};
    if(previous===null&&current)return current;
    const next={...current};
    for(const [key,item] of Object.entries(value)){
      if(!/^(airp\.[a-zA-Z]+|rpcore\.(stream|ambienceGap)|settings|activeId|\/mods|\/characters)$/.test(key))
        throw Error('未知偏好项');
      if(previous&&JSON.stringify(current?.[key]??null)!==JSON.stringify(previous[key]??null))
        throw Error(`酒馆配置已在其他窗口更新，请刷新${displayName}`);
      next[key]=item;
    }
    await upload(name,next);
    return previous===null?next:true;
  }
  return async({action,id,save,previous,key,value,includeSave,limit})=>{
    if(action==='homeFile'){
      if(typeof key!=='string'||!/^[a-z0-9_-][a-z0-9_.-]{0,95}$/i.test(key))throw Error('无效首页资源名');
      const name=prefix+'home-'+key+'.bin';
      // A single file keeps the URL, timestamp and body together across concurrent refreshes.
      if(value!==undefined){
        const {blob,key:url,saved}=value;
        if(!(blob instanceof Blob)||!blob.size||typeof url!=='string'||!Number.isFinite(saved))
          throw Error('无效首页资源');
        const header=new TextEncoder().encode(JSON.stringify([url,saved,blob.type,blob.size]));
        const length=new DataView(new ArrayBuffer(4));
        length.setUint32(0,header.length);
        return upload(name,new Uint8Array(await new Blob([length,header,blob]).arrayBuffer()));
      }
      const res=await request('/user/files/'+name,{cache:'no-store',redirect:'error'});
      if(!res.ok)return;
      const data=await res.blob();
      if(data.size<4)return;
      const offset=4+new DataView(await data.slice(0,4).arrayBuffer()).getUint32(0);
      if(offset>=data.size)return;
      const [url,saved,type,size]=JSON.parse(await data.slice(4,offset).text());
      if(data.size-offset===size)return {key:url,saved,blob:data.slice(offset,data.size,type)};
      return;
    }
    if(action==='preferences')return exclusive(()=>preferences(value,previous));
    if(action==='latest')return exclusive(()=>latest(includeSave));
    if(action==='list')return ids();
    if(action==='catalog')return exclusive(cards);
    if(action==='context'){
      const name=prefix+'context.json';
      const current=async()=>await load(name)??{revision:null,entries:{}};
      if(value===undefined)return current();
      if(!valid(value?.revision)||!value.entries||typeof value.entries!=='object')throw Error('无效的上下文配置');
      return exclusive(async()=>{
        if((await current()).revision!==previous)throw Error('上下文配置已更新，请重新打开');
        await upload(name,value);
        return value;
      });
    }
    if(!valid(id))throw Error('无效存档编号');
    if(action==='requests')return exclusive(()=>journal(id,key,value,limit));
    if(action==='artwork'){
      const name=prefix+'art-'+id+'.bin';
      if(value!==undefined){
        if(!(value instanceof Blob)||!await imageType(value))throw Error('原图格式错误');
        return upload(name,new Uint8Array(await value.arrayBuffer()));
      }
      const res=await request('/user/files/'+name,{cache:'no-store',redirect:'error'});
      if(res.status===404)return;
      if(!res.ok)throw Error('酒馆原图读取失败');
      const blob=await res.blob(),type=await imageType(blob);
      return type?blob.slice(0,blob.size,type):undefined;
    }
    if(action==='media'){
      if(!['web-image','selection'].includes(key))throw Error('无效图片记录');
      const name=prefix+key+'-'+id+'.json';
      if(value===undefined)return load(name);
      return upload(name,value);
    }
    if(action==='read')return exclusive(()=>read(id,previous));
    if(action==='delete')return exclusive(async()=>{
      const entries=await ids(),{head,meta:current}=await open(id);
      if(!entries.includes(id)||!current||updated(current)!==previous)throw Error('存档已更新，请重新选择');
      const keys=pageKeys(head);
      // Invalidate Continue before unlinking. An interrupted delete can rebuild it from disk.
      const pointer=await load(recent);
      if(pointer?.id===id)await upload(recent,{dirty:(pointer.dirty??[]).filter(key=>key!==id)});
      await unlink(filename(id));
      if(cache?.id===id)cache=null;
      if(lastCard?.id===id)lastCard=null;
      await discard(id,keys);
      await upload(index,entries.filter(key=>key!==id));
    });
    if(action!=='write'||save?.id!==id||!Array.isArray(save.floors)||!save.state||!save.config)
      throw Error('无效的酒馆存档操作');
    return exclusive(async()=>{
      const {head:base,meta:current}=await open(id);
      if((current?._webUpdated??null)!==previous||Boolean(current)!==(previous!==null))
        throw Error('存档已更新，请重新载入');
      if(!current){
        const entries=await ids();
        // Reserve first. If a transfer fails, the list ignores this missing file.
        if(!entries.includes(id))await upload(index,[...entries,id]);
      }
      const pages=await fragments(id,base);
      const {head,text,added,removed}=planPages(save,base,pages);
      const card=saveCard(save,new Blob([text]).size);
      if(paged(head))head.push({id,_webUpdated:save._webUpdated,created:save.created,catalogVersion,card});
      let publishing=false;
      try{
        await batch(added,page=>upload(fragment(id,page.key),page));
        // Recheck after a long upload. The root is the sole commit point.
        if(added.length&&((await open(id)).meta?._webUpdated??null)!==previous)
          throw Error('存档已更新，请重新载入');
        const pointer=await load(recent);
        const dirty=new Set(pointer?.dirty??[]);
        dirty.add(id);
        lastCard=null;
        await upload(recent,{id,updated:updated(save),dirty:[...dirty]});
        publishing=true;
        await upload(filename(id),head);
      }catch(error){
        // A lost acknowledgement can mean the new root is already live.
        // Never remove its pages when the outcome cannot be established.
        if(publishing){
          const actual=await load(filename(id));
          if(JSON.stringify(actual)!==JSON.stringify(head)){
            const live=new Set(pageKeys(actual));
            await discard(id,added.map(p=>p.key).filter(key=>!live.has(key)));
            throw error;
          }
        }else{
          await discard(id,added.map(p=>p.key));
          throw error;
        }
      }
      for(const key of removed)pages.delete(key);
      for(const page of added)pages.set(page.key,page);
      cache={id,pages};
      lastCard=card;
      await discard(id,removed);
    });
  };
}
