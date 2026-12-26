import {pluginId} from './environment.js';
import {tavernFileIO} from './tavern-files.js';

const edition=pluginId==='gameHelperRe'?'正式版':'调试版';

export async function resetConfig(ctx,ui=window){
  if(!ui.confirm(`恢复${edition}默认配置？将备份并清除自定义 MOD 预设、全局设置和上下文注入覆盖。已有存档的后续回合也将使用默认注入。\n保留角色档案、存档、档内 MOD、登录和另一版本的数据。请先关闭其他设备上的${edition}。`))return;
  const {load,upload}=tavernFileIO(()=>ctx.getRequestHeaders(),ui.fetch.bind(ui));
  const changes=[];
  for(const key of ['preferences','context']){
    const name=pluginId+'-'+key+'.json';
    const current=await load(name);
    if(current===undefined)continue;
    if(!current||typeof current!=='object'||Array.isArray(current))throw Error('配置格式异常 '+name);
    const next=key==='preferences'?{'/characters':current['/characters']}:{revision:null,entries:{}};
    if(JSON.stringify(current)!==JSON.stringify(next))changes.push({name,current,next});
  }
  if(!changes.length)return false;
  const backup=pluginId+'-backup-'+crypto.randomUUID()+'.json';
  await upload(backup,Object.fromEntries(changes.map(({name,current})=>[name,current])));
  try{
    for(const {name,current,next} of changes){
      if(JSON.stringify(await load(name))!==JSON.stringify(current))throw Error('配置已被修改，请刷新后重试');
      await upload(name,next);
    }
  }catch(e){throw Error('重置未完成，原配置已备份到 user/files/'+backup+'。'+e.message)}
  return backup;
}

export function mountConfigReset(panel){
  const config=document.createElement('button');
  config.type='button';
  config.textContent=`恢复${edition}默认配置`;
  config.onclick=async()=>{
    config.disabled=true;
    try{
      if(!navigator.locks)throw Error('请在本机 localhost 或 127.0.0.1 的酒馆中重置');
      await navigator.locks.request(pluginId+':player',{ifAvailable:true},async lock=>{
        if(!lock||document.getElementById(pluginId+'-player'))
          throw Error(`请先收起${edition}并刷新酒馆，关闭其他${edition}标签页后重试`);
        await navigator.locks.request(pluginId+':files',async()=>{
          const backup=await resetConfig(SillyTavern.getContext());
          if(backup===false)toastr.info(`${edition}已是默认配置`);
          if(backup)toastr.success(`${edition}已恢复默认配置，备份位于 user/files/`+backup);
        });
      });
    }catch(e){toastr.error(e.message)}
    finally{config.disabled=false}
  };
  if(pluginId==='gameHelperRe')panel.prepend(config);
  else panel.append(config);
}
