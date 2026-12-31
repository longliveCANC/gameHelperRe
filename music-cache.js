// IndexedDB also works on local HTTP LANs. Keep audio out of saves and account sync.
export const cacheDefaults={ttlMs:24*60*60*1000,timeoutMs:45000,maxBytes:32*1024*1024};
function open(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('airp-bgm',1);
    request.onupgradeneeded=()=>{
      const tracks=request.result.createObjectStore('tracks');
      tracks.createIndex('expires','expires');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

let db;
async function access(key,entry,alias){
  const connection=await (db??=open().catch(error=>{db=null;throw error}));
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction('tracks','readwrite');
    const tracks=tx.objectStore('tracks'),now=Date.now();
    if(!entry){
      const expired=tracks.index('expires').openKeyCursor(IDBKeyRange.upperBound(now));
      expired.onsuccess=()=>{
        const cursor=expired.result;
        if(cursor){tracks.delete(cursor.primaryKey);cursor.continue()}
      };
    }
    if(alias)tracks.put({target:key,expires:alias.expires},alias.key);
    const request=entry?tracks.put(entry,key):tracks.get(key);
    tx.oncomplete=()=>{
      const hit=request.result;
      resolve(!entry&&hit?.expires>now?hit:null);
    };
    tx.onabort=()=>reject(tx.error);
  });
}


export async function musicStore({key,entry,alias}){
  if(entry){
    if(entry.target)return access(key,entry);
    if(!(entry.track.blob instanceof Blob)||entry.track.blob.size>cacheDefaults.maxBytes)throw Error('音频无效');
    return access(key,entry,alias);
  }
  const hit=await access(key);
  if(hit?.target)return (await access(hit.target))?.track;
  return hit?.track;
}
