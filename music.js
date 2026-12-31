import {cacheDefaults,musicStore} from './music-cache.js';

// Only public NetEase metadata and audio hosts are allowed.
const endpoints={
  search:'https://music.163.com/api/search/get/web',
  player:'https://music.163.com/api/song/enhance/player/url',
};
const local=()=>['127.0.0.1','localhost','[::1]'].includes(location.hostname);

export function musicURL(action,params){
  if(!Object.hasOwn(endpoints,action))throw Error('未知音乐请求');
  const url=new URL(endpoints[action]);
  for(const key of action==='search'?['s','type','limit','offset']:['ids','br']){
    if(typeof params?.[key]!=='string')throw Error('音乐参数无效');
    url.searchParams.set(key,params[key]);
  }
  return url.href;
}

async function proxy(url,timeout=4000){
  return fetch('/proxy/'+encodeURIComponent(url),{
    // Tavern checks its session before /proxy. Do not pass HTTP Basic credentials upstream.
    mode:'same-origin',credentials:'same-origin',headers:{Authorization:''},
    referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(timeout)
  });
}

// SillyTavern explicitly rejects its own origin before making any outbound request.
export async function checkProxy(request=proxy,origin=location.origin){
  const response=await request(origin+'/');
  const http=response.status;
  if(http===400||http===404){
    const message=await response.text();
    if(http===404&&message.includes('CORS proxy is disabled'))return {state:'disabled'};
    if(http===400&&message.includes('Circular requests are not allowed'))return {state:'enabled'};
  }
  return {state:'unknown',http};
}

// Only the line number and boolean leave this extension. No write permission is requested.
export function locateProxyText(source){
  const lines=source.split(/\r\n?|\n/);
  const index=lines.findIndex(line=>line.startsWith('enableCorsProxy:'));
  if(index<0)throw Error('未找到 enableCorsProxy，请检查是否为酒馆根目录的 config.yaml');
  if(lines.slice(index+1).some(line=>line.startsWith('enableCorsProxy:')))
    throw Error('找到多个 enableCorsProxy，请在编辑器中核对');
  const value=lines[index].match(/^enableCorsProxy:\s*(true|false)\s*(?:#.*)?$/);
  return {line:index+1,enabled:value?value[1]==='true':undefined};
}

// Render in the tavern, outside the game frame. Only reveal other values on demand.
function previewConfig(source,{line,enabled}){
  const host=document.createElement('div');
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>
    dialog{width:min(44rem,94vw);max-width:none;max-height:90dvh;padding:0;border:1px solid #464951;
      color:#e6e8ef;background:#121419;font:14px/1.6 system-ui,sans-serif;color-scheme:dark;scrollbar-width:none}
    dialog::backdrop{background:#040509bc}
    header,footer{display:flex;align-items:center;gap:0 1em;padding:.55em 1.15em;flex-wrap:wrap}
    header{font-weight:600;letter-spacing:.04em}
    span,footer{color:#afb6c5;font-weight:400}
    button{margin-left:auto;background:none;border:none;padding:0;width:44px;height:44px;font:24px system-ui;color:inherit;cursor:pointer}
    label{display:flex;align-items:center;gap:.4em;min-height:44px;cursor:pointer}
    :focus-visible{outline:1px solid #bccce8;outline-offset:-2px}
    section{height:min(48dvh,24rem);background:#0b0c10;overflow:auto;scrollbar-width:none;
      font:14px/1.85 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
    ::-webkit-scrollbar{display:none}
    section div{display:grid;grid-template-columns:5ch minmax(0,1fr);gap:1ch;padding-right:1ch;color:#929aaa}
    section div::before{content:attr(data-number);text-align:right;color:#777e8b;user-select:none}
    section [aria-current]{background:#283345;box-shadow:inset 2px 0 #bbd4fa;color:white}
    section [aria-current]::before{color:#bbd4fa}
  </style>
  <dialog aria-label="config.yaml 只读预览">
    <header>config.yaml <span>只读 · 第 ${line} 行</span>
      <button type="button" title="关闭" aria-label="关闭预览">×</button>
    </header>
    <section tabindex="0" aria-label="配置文件"></section>
    <footer><label><input type="checkbox">显示全文</label><span></span></footer>
  </dialog>`;
  const dialog=root.querySelector('dialog'),view=root.querySelector('section');
  const reveal=root.querySelector('input');
  root.querySelector('footer span').textContent=enabled?'已设为 true，请重启酒馆':
    enabled===false?'手动改为 true，保存后重启酒馆':'请在编辑器中核对这一项';
  const lines=source.split(/\r\n?|\n/);
  const rows=lines.map((_,i)=>{
    const row=document.createElement('div');
    row.dataset.number=i+1;
    return row;
  });
  const target=rows[line-1];
  target.setAttribute('aria-current','true');
  for(const row of rows)view.append(row);
  function render(){
    rows.forEach((row,i)=>{
      const text=lines[i];
      if(reveal.checked)row.textContent=text;
      else if(row===target)row.textContent=text.split('#')[0];
      else row.textContent=text.trim()?(text.match(/^\s*[\w.-]+:/)?.[0]??'')+' …':'';
    });
    target.scrollIntoView({block:'center'});
  }
  reveal.onchange=render;
  root.querySelector('button').onclick=()=>dialog.close();
  dialog.onclose=()=>host.remove();
  document.body.append(host);
  dialog.showModal();
  render();
}

let lastConfig;
async function locate(preview){
  if(navigator.userActivation?.isActive===false)throw Error('请在编辑器中搜索 enableCorsProxy');
  let file,handle;
  try{
    if(window.showOpenFilePicker){
      [handle]=await window.showOpenFilePicker({
        id:'gameHelperRe-tavern-config',startIn:lastConfig,multiple:false,
        types:[{description:'酒馆 config.yaml',accept:{'text/plain':['.yaml']}}]
      });
      file=await handle.getFile();
    }else{
      const picker=document.createElement('input');
      picker.type='file';
      picker.accept='.yaml';
      file=await new Promise(resolve=>{
        picker.onchange=()=>resolve(picker.files[0]);
        picker.oncancel=()=>resolve();
        picker.click();
      });
    }
  }catch(error){
    if(error.name==='AbortError')return {state:'cancel'};
    throw Error('无法打开文件，请在编辑器中搜索 enableCorsProxy');
  }
  if(!file)return {state:'cancel'};
  if(file.name!=='config.yaml')throw Error('请选择酒馆根目录的 config.yaml');
  const source=await file.text().catch(()=>{throw Error('无法读取 config.yaml')});
  const result=locateProxyText(source);
  preview(source,result);
  lastConfig=handle;
  return {state:'located',...result};
}

export async function tavernMusic({action,params},preview=previewConfig){
  if(action==='cache')return musicStore(params);
  if(!local())return {state:'remote'};
  if(action==='audio'){
    const url=new URL(params.url);
    if(url.protocol!=='https:'||!url.hostname.endsWith('.music.126.net')||url.port||url.username||url.password)
      throw Error('音乐地址无效');
    const response=await proxy(url.href,cacheDefaults.timeoutMs);
    if(response.status!==200)throw Error('音乐下载失败');
    const parts=[];
    let size=0;
    for await(const part of response.body){
      size+=part.byteLength;
      if(size>cacheDefaults.maxBytes)throw Error('资源过大');
      parts.push(part);
    }
    const length=Number(response.headers.get('content-length'));
    if(!response.headers.has('content-encoding')&&length&&size!==length)throw Error('资源下载不完整');
    return new Blob(parts,{type:response.headers.get('content-type')??''});
  }
  if(action==='status')return checkProxy();
  if(action==='locate')return locate(preview);
  const response=await proxy(musicURL(action,params));
  return {status:response.status,body:response.ok?await response.json():undefined};
}
