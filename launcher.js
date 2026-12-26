import {mountConfigReset} from './reset-config.js';
import {displayName} from './project-name.js';
import {shared} from './shared.js';

const size=44,margin=8,key='airp.launcher';
const clamp=(n,max)=>Math.max(0,Math.min(n,max));
export function dock(width,height,left,ratio){
  const range=Math.max(0,height-size-2*margin);
  return {x:left?margin:Math.max(margin,width-size-margin),y:margin+range*clamp(ratio,1)};
}

function createLauncher(){
  const host=document.createElement('div');
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{all:initial;position:fixed;inset:0 auto auto 0;z-index:30000;color:#ebebed;font:14px/1.45 system-ui,sans-serif}
    [hidden]{display:none!important}
    button,label{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:9px 10px;
      background:none;border:none;color:inherit;font:inherit;cursor:pointer;border-radius:8px;text-align:left}
    button:hover,label:hover{background:#ffffff10}
    button:disabled{opacity:.5;cursor:default}
    :focus-visible{outline:2px solid silver;outline-offset:2px}
    #orb{position:absolute;width:${size}px;height:${size}px;padding:0;justify-content:center;touch-action:none;
      border:1px solid #aaaeb3;border-radius:50%;background:#171719;color:#eee;opacity:.78;
      user-select:none;-webkit-touch-callout:none;transition:transform .2s ease-out,opacity .16s}
    #orb:is(:hover,:focus-visible,:active){opacity:1}
    #orb.drag{transition:none;cursor:grabbing}
    svg{pointer-events:none}
    section{position:absolute;box-sizing:border-box;width:min(244px,calc(100vw - 16px));max-height:calc(100dvh - 16px);
      overflow:auto;scrollbar-width:none;padding:7px;border:1px solid #49494c;border-radius:15px;background:#19191bf7}
    section::-webkit-scrollbar{display:none}
    summary,[role=status]{font-size:13px;color:#c5c5c9;padding:8px 10px;cursor:pointer}
    [role=status]:empty{display:none}
    
    section{font-family:"Noto Serif SC","Songti SC",SimSun,serif;letter-spacing:.04em;padding:10px}
    summary{padding-block:12px;color:#d5d5d8}
    summary span{float:right;font:13px Georgia,serif;color:#bbb}
    label{flex-direction:row-reverse;justify-content:space-between;min-height:44px;font-size:13px}
    input{appearance:none;display:flex;align-items:center;flex:none;margin:0;width:34px;height:18px;
      border:1px solid #777;border-radius:12px;padding:3px;background:#29292c;cursor:pointer}
    input:before{content:'';width:10px;height:10px;border-radius:50%;background:#aaa}
    input:checked{background:#e1e1e4;border-color:#eee}
    input:checked:before{margin-left:auto;background:#19191b}
    details:has(input) button{justify-content:center;min-height:38px;margin:4px 0;background:#ffffff0c}
    details:has(input) button:first-of-type:before{content:'↻';font:18px system-ui}
    details:has(input) button:last-of-type{color:#171719;background:linear-gradient(115deg,#bbbcc0,#f5f5f5);
      border-radius:0;clip-path:polygon(0 7px,7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%)}
    details:has(input) button:hover{background:#cfcfd2;color:#171719}
    #hide{color:#bdbdc2;font-size:13px}
    [role=status]{cursor:default;text-align:center}
    
    details{border-top:1px solid #ffffff20;margin-top:4px}
    @media(prefers-reduced-motion:reduce){#orb{transition:none}}
  </style>
  <button id="orb" aria-expanded="false" aria-controls="actions">
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" aria-hidden="true">
      <path d="M14 2.5 24 8v12l-10 5.5L4 20V8Z"/><path d="m4 20 10-17.5L24 20 4 20Z M4 8l10 17.5L24 8" stroke-opacity=".72"/>
    </svg>
  </button>
  <section id="actions" aria-label="快捷菜单" hidden><div></div><button id="hide">隐藏悬浮球</button></section>`;
  document.body.append(host);
  const orb=root.querySelector('#orb'),panel=root.querySelector('section'),entries=panel.querySelector('div');
  let left=false,ratio=.62,primary,gesture,timer;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    left=saved?.left===true;
    if(Number.isFinite(saved?.ratio))ratio=saved.ratio;
    orb.hidden=saved?.hidden===true;
  }catch{}
  function save(){
    try{localStorage.setItem(key,JSON.stringify({left,ratio,hidden:orb.hidden}))}catch{}
  }
  function move(x,y){orb.style.transform='translate('+x+'px,'+y+'px)'}
  function layout(){
    const {x,y}=dock(innerWidth,innerHeight,left,ratio);
    move(x,y);
    if(panel.hidden)return;
    panel.style.left=(left?Math.min(x+size+margin,innerWidth-panel.offsetWidth-margin):Math.max(margin,x-margin-panel.offsetWidth))+'px';
    panel.style.top=Math.max(margin,Math.min(y,innerHeight-panel.offsetHeight-margin))+'px';
  }
  function close(){panel.hidden=true;orb.setAttribute('aria-expanded','false')}
  function menu(){
    panel.hidden=false;
    orb.setAttribute('aria-expanded','true');
    layout();
    entries.querySelector('button').focus();
  }
  root.querySelector('#hide').onclick=()=>{close();orb.hidden=true;save()};
  document.addEventListener('pointerdown',e=>{if(!e.composedPath().includes(host))close()},true);
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!panel.hidden){e.stopPropagation();close();orb.focus()}
    if(e.key==='ArrowDown'&&e.target===orb){e.preventDefault();menu()}
  });
  window.addEventListener('resize',layout);
  new ResizeObserver(layout).observe(panel);
  orb.oncontextmenu=e=>{e.preventDefault();clearTimeout(timer);menu()};
  orb.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    close();
    orb.setPointerCapture(e.pointerId);
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,start:dock(innerWidth,innerHeight,left,ratio)};
    timer=setTimeout(menu,480);
  };
  orb.onpointermove=e=>{
    if(gesture?.id!==e.pointerId||!panel.hidden)return;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
    if(!gesture.drag&&Math.hypot(dx,dy)<6)return;
    clearTimeout(timer);
    gesture.drag=true;
    orb.classList.add('drag');
    gesture.xPos=clamp(gesture.start.x+dx,innerWidth-size);
    gesture.yPos=clamp(gesture.start.y+dy,innerHeight-size);
    move(gesture.xPos,gesture.yPos);
  };
  function finish(e){
    if(gesture?.id!==e.pointerId)return;
    clearTimeout(timer);
    const g=gesture;
    gesture=null;
    orb.classList.remove('drag');
    if(e.type==='pointerup'&&g.drag){
      left=g.xPos+size/2<innerWidth/2;
      ratio=clamp((g.yPos-margin)/Math.max(1,innerHeight-size-margin*2),1);
      save();
    }
    layout();
    if(e.type==='pointerup'&&!g.drag&&panel.hidden)primary.click();
  }
  orb.onpointerup=orb.onpointercancel=orb.onlostpointercapture=finish;
  orb.onclick=e=>{if(e.detail===0)primary.click()};
  layout();
  return {panel,close,enabled(value){
    if(typeof value==='boolean'){close();orb.hidden=!value;save();layout()}
    return !orb.hidden;
  },add(id,open){
    const item=document.createElement('button');
    item.textContent=id==='gameHelperRe'?`进入 ${displayName}`:`进入 ${displayName} 调试版`;
    item.onclick=()=>{close();open()};
    entries.append(item);
    if(!primary||id==='gameHelperRe')primary=item;
    orb.title=primary.textContent+' · 长按或右键打开菜单';
    orb.setAttribute('aria-label',orb.title);
  }};
}

export function launcherFor(id,open){
  const launcher=shared.launcher??=createLauncher();
  launcher.add(id,open);
  if(!launcher.tools){
    launcher.tools=document.createElement('details');
    launcher.tools.innerHTML='<summary>调试工具</summary>';
    launcher.panel.append(launcher.tools);
  }
  mountConfigReset(launcher.tools);
  return launcher;
}
