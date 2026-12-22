const official=/^https:\/\/github\.com\/longliveCANC\/gameHelperRe(?:\.git)?\/?$/i;
const preference='gameHelperRe.autoUpdate';

export function pluginUpdates({context,saveSettings,scope,request=fetch,notify}){
  let state='idle',busy=false,error='';
  const snapshot=()=>({state,busy,error,auto:context().extensionSettings[preference]===true});
  async function post(route,global){
    const response=await request('/api/extensions/'+route,{
      method:'POST',headers:context().getRequestHeaders(),signal:AbortSignal.timeout(60000),
      body:JSON.stringify({extensionName:'gameHelperRe',global})
    });
    if(!response.ok)throw Error(response.status===403?'请联系酒馆管理员更新全局插件':'酒馆更新请求失败，请检查 GitHub 连接');
    return response.json();
  }
  async function run(action,value){
    if(action==='status'||busy)return snapshot();
    busy=true;error='';notify(snapshot());
    try{
      if(action==='auto'&&typeof value==='boolean'){
        const settings=context().extensionSettings,old=settings[preference];
        settings[preference]=value;
        try{await saveSettings()}catch{settings[preference]=old;throw Error('未能保存自动更新设置')}
      }else if((action==='check'||action==='install')&&state!=='installed'){
        const global=await scope();
        const info=await post('version',global);
        if(!info.remoteUrl)throw Error('请先通过酒馆「安装扩展」从 GitHub 安装正式版');
        if(!official.test(info.remoteUrl)||info.currentBranchName!=='main')
          throw Error('当前来源或分支与正式版不同，请在酒馆扩展管理中检查');
        if(typeof info.isUpToDate!=='boolean')throw Error('酒馆没有返回版本状态');
        state=info.isUpToDate?'latest':'available';
        if(state==='available'&&action==='install'){
          const result=await post('update',global);
          if(typeof result.isUpToDate!=='boolean')throw Error('请在酒馆扩展管理中确认更新结果');
          state='installed';
        }
      }
    }catch(e){
      error=e.name==='TimeoutError'?'更新请求超时，请在酒馆扩展管理中确认结果':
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
  function notify({state,busy,error,auto:enabled}){
    auto.checked=enabled;
    auto.disabled=check.disabled=install.disabled=busy;
    install.style.display=state==='available'?'':'none';
    check.style.display=state==='installed'?'none':'';
    status.textContent=busy?'处理中…':error||messages[state];
  }
  async function scope(){
    const {extensionTypes}=await import('/scripts/extensions.js');
    const type=extensionTypes['third-party/gameHelperRe'];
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
  fetch(new URL('./manifest.json',import.meta.url),{cache:'no-store'}).then(r=>r.json())
    .then(info=>{box.querySelector('span').textContent='v'+info.version}).catch(()=>{});
  if(service.snapshot().auto)void service.run('install').then(({state,error})=>{
    if(state==='installed')toastr.success('gameHelperRe 已更新，请刷新酒馆生效');
    else if(error)toastr.warning('gameHelperRe · '+error);
  });
  return service;
}
