import {displayName} from './project-name.js';
import {pluginId} from './environment.js';
const titleName=displayName+(pluginId.endsWith('_debug')?'_debug':'');
const visibleKey=pluginId+'.visible';

export function playerURL(base,origin){
  const launch=new URL(base);
  launch.searchParams.set('tavern',origin);
  launch.hash='assa='+origin;
  return launch.href;
}

// Keep one browsing context attached to the tavern. Closing the dialog only hides it.
export function tavernPlayer(base,owner=window){
  const doc=owner.document,origin=new URL(base).origin;
  let dialog,frame,title,loaded=false;
  function remember(open){
    try{
      if(open)owner.sessionStorage.setItem(visibleKey,'1');
      else owner.sessionStorage.removeItem(visibleKey);
    }catch{} // A private browser may disable tab storage.
  }
  function notify(){
    if(!loaded)return;
    frame.contentWindow?.postMessage({type:'assa:visibility',visible:dialog.open},origin);
  }
  let motion,closing=false;
  function transition(hide){
    motion?.cancel();
    if(!dialog.animate||owner.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const frames=[{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}];
    motion=dialog.animate(hide?frames.reverse():frames,{
      duration:hide?160:220,easing:hide?'ease-in':'cubic-bezier(.16,.72,.27,1)',fill:'backwards',
    });
    return motion;
  }
  function minimize(){
    if(!dialog.open||closing)return;
    closing=true;
    remember(false);
    const finish=()=>{
      closing=false;
      dialog.close();
      if(doc.title===titleName)doc.title=title;
      notify();
    };
    const animation=transition(true);
    if(animation)animation.onfinish=finish;
    else finish();
  }
  function mount(){
    const host=doc.createElement('div');
    host.id=pluginId+'-player';
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<style>
      dialog{position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;
        margin:0;padding:0;border:0;overflow:hidden;background:#0c0d0f;color:#e1e2e5}
      dialog::backdrop{background:transparent}
      iframe{display:block;width:100%;height:100%;border:0}
      button{position:absolute;top:env(safe-area-inset-top,0px);left:50%;transform:translateX(-50%);
        padding:0;width:48px;height:32px;border:0;background:transparent;color:inherit;cursor:pointer}
      svg{display:block;margin:auto;opacity:.72;filter:drop-shadow(0 1px 2px #000)}
      button:is(:focus-visible,:hover) svg{opacity:1}
    </style>
    <dialog aria-label="${titleName.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;")}">
      <iframe title="${titleName.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;")}" allow="fullscreen; autoplay; accelerometer; gyroscope; clipboard-write 'src'"></iframe>
      <button type="button" aria-label="收起游戏，返回酒馆" title="收起游戏，返回酒馆">
        <svg width="38" height="16" viewBox="0 0 38 16" aria-hidden="true">
          <path d="M2 5H11L19 10L27 5H36" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/>
        </svg>
      </button>
    </dialog>`;
    dialog=root.querySelector('dialog');
    frame=root.querySelector('iframe');
    root.querySelector('button').onclick=minimize;
    dialog.oncancel=event=>{event.preventDefault();minimize()};
    const manifest=owner.fetch(new URL('./manifest.json',import.meta.url),{cache:'no-store'})
      .then(response=>response.json()).catch(()=>null);
    frame.onload=async()=>{
      loaded=true;
      notify();
      const info=await manifest;
      if(info?.version)frame.contentWindow?.postMessage({type:'assa:version',version:info.version},origin);
    };
    frame.src=playerURL(base,owner.location.origin);
    doc.body.append(host);
  }
  function open(){
    if(!dialog)mount();
    if(!dialog.open){
      title=doc.title;
      dialog.showModal();
      transition(false);
      doc.title=titleName;
      remember(true);
      notify();
    }
    frame.focus();
  }
  function restore(){
    try{return owner.sessionStorage.getItem(visibleKey)==='1'}catch{return false}
  }
  function accepts(event){
    return Boolean(frame?.contentWindow)&&event.source===frame.contentWindow&&event.origin===origin;
  }
  return {open,restore,accepts};
}
