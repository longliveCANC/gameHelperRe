import {webBase} from './environment.js';
const official=/^https:\/\/(?:github\.com\/longliveCANC\/gameHelperRe|gitee\.com\/longlivecanc\/game-helper-re)(?:\.git)?\/?$/i;
// SillyTavern derives the install folder from the repository URL, not display_name.
const folder=new URL('.',import.meta.url).pathname.split('/').at(-2);
const extensionName=folder==='game-helper-re'?folder:'gameHelperRe';
const preference='gameHelperRe.autoUpdate';
const base=webBase('localhost');
const versionFormat=/^\d+\.\d+\.\d+$/;
async function readVersion(url){
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error('暂时无法读取版本，请重试');
  const {version}=await response.json();
  if(!versionFormat.test(version))throw Error('版本信息无效，请重试');
  return version;
}

export function pluginUpdates({context,saveSettings,scope,request=fetch,notify,versionOf=readVersion}){
  let state='idle',busy=false,error='',latest='',current='';
  const snapshot=()=>({state,busy,error,latest,current,auto:context().extensionSettings[preference]===true});
  async function post(route,global){
    const response=await request('/api/extensions/'+route,{
      method:'POST',headers:context().getRequestHeaders(),signal:AbortSignal.timeout(15000),
      body:JSON.stringify({extensionName,global})
    });
    if(!response.ok)throw Error(response.status===403?'请联系酒馆管理员更新全局插件':'酒馆无法连接已安装的更新源，请检查网络后重试');
    return response.json();
  }
  async function run(action,value){
    if(action==='status'||busy)return snapshot();
    busy=action;error='';notify(snapshot());
    try{
      if(action==='auto'&&typeof value==='boolean'){
        const settings=context().extensionSettings,old=settings[preference];
        settings[preference]=value;
        try{await saveSettings()}catch{settings[preference]=old;throw Error('未能保存自动更新设置')}
      }else if((action==='check'||action==='install')&&state!=='installed'){
        [current,latest]=await Promise.all([versionOf(new URL('./manifest.json',import.meta.url)),versionOf(base+'plugin/version.json')]);
        state=latest.localeCompare(current,'en',{numeric:true})>0?'available':'latest';
        if(state==='available'&&action==='install'){
          const global=await scope();
          const info=await post('version',global);
          if(!info.remoteUrl)throw Error('请通过酒馆「安装扩展」安装正式版');
          if((!official.test(info.remoteUrl)&&info.remoteUrl!==base+'gameHelperRe.git')||info.currentBranchName!=='main')
            throw Error('当前来源或分支与正式版不同，请在酒馆扩展管理中检查');
          if(info.isUpToDate!==false)throw Error('安装源尚未同步，请稍后重试');
          await post('update',global);
          const installed=await versionOf(new URL('./manifest.json',import.meta.url));
          if(installed.localeCompare(latest,'en',{numeric:true})<0)throw Error('未检测到新版本，请刷新酒馆后重试');
          state='installed';
        }
      }
    }catch(e){
      error=e.name==='TimeoutError'?'连接超时，请重试':
        e.name==='Error'?e.message:'无法连接酒馆更新服务';
    }finally{busy=false;notify(snapshot())}
    return snapshot();
  }
  return {run,snapshot};
}

export function mountUpdates(context,saveSettings){
  const box=document.createElement('details');
  box.innerHTML=`<summary>gameHelperRe <span></span></summary>
    <label class="checkbox_label"><input type="checkbox">启动酒馆时自动更新</label>
    <button type="button" class="menu_button">检查更新</button>
    <button type="button" class="menu_button">立即更新</button>
    <div role="status"></div>`;
  document.querySelector('#extensions_settings')?.append(box);
  const auto=box.querySelector('input'),[check,install]=box.querySelectorAll('button');
  const status=box.querySelector('[role=status]');
  const messages={idle:'',available:'发现新版本',latest:'已是最新版本',installed:'更新完成，请刷新酒馆生效'};
  function notify({state,busy,error,auto:enabled,latest}){
    auto.checked=enabled;
    auto.disabled=check.disabled=install.disabled=busy;
    install.style.display=state==='available'?'':'none';
    check.style.display=state==='installed'?'none':'';
    status.textContent=busy?({check:'正在检查…',install:'正在更新…',auto:'正在保存…'}[busy]):error||
      (state==='available'?'可更新至 v'+latest:messages[state]);
  }
  async function scope(){
    const {extensionTypes}=await import('/scripts/extensions.js');
    const type=extensionTypes['third-party/'+extensionName];
    if(type==='local')return false;
    if(type!=='global')throw Error('请在酒馆扩展管理中确认正式版安装位置');
    if(!(await import('/scripts/user.js')).isAdmin())throw Error('全局插件需要酒馆管理员更新');
    return true;
  }
  const service=pluginUpdates({context,saveSettings,scope,notify});
  check.onclick=()=>service.run('check');
  install.onclick=()=>service.run('install');
  auto.onchange=()=>service.run('auto',auto.checked);
  notify(service.snapshot());
  readVersion(new URL('./manifest.json',import.meta.url))
    .then(version=>{box.querySelector('span').textContent='v'+version}).catch(()=>{});
  if(service.snapshot().auto)void service.run('install').then(({state,error})=>{
    if(state==='installed')toastr.success('gameHelperRe 已更新，请刷新酒馆生效');
    else if(error)toastr.warning('gameHelperRe · '+error);
  });
  return service;
}
