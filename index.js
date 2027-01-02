import {displayName} from './project-name.js';
import {defaultCard,tavernInfo} from './default-card.js';
import {selected_world_info,world_info,METADATA_KEY} from '/scripts/world-info.js';
import {isGenerating,saveSettings} from '/script.js';
import {characterBinding,recoverCharacter} from './character.js';
import {generationSettings,requestObserver} from './request-trace.js';
import {readGeneration} from './response.js';
import {pluginId,webBase} from './environment.js';
import {launcherFor} from './launcher.js';
import {shared} from './shared.js';
import {tavernPlayer} from './player.js';
import {mountUpdates} from './updates.js';
import {tavernMusic} from './music.js';
import {tavernFiles} from './tavern-files.js';
import {render} from './render.js';
import {promptStory,renderStory} from './story.js';
import {registerMacros} from './macros.js';

const fetchGeneration=shared.fetchTurn??=requestObserver(globalThis);
const context=()=>SillyTavern.getContext();
const install=shared.install??=defaultCard(context,fetch,navigator.locks,()=>world_info);
const binding=shared.binding??=characterBinding(context,()=>isGenerating()||document.querySelector('#curEditTextarea,.reasoning_edit_textarea'),install);
let personaRevision=0;
async function openingPlayer(){
  const {name1,powerUserSettings}=context();
  return {name:name1,revision:personaRevision,description:powerUserSettings.persona_description??''};
}
async function editOpeningDescription({revision,name,previous,description}){
  const {name1,powerUserSettings}=context();
  const field=document.getElementById('persona_description');
  if(personaRevision!==revision||name1!==name||previous!==(powerUserSettings.persona_description??''))
    throw Error('酒馆人设已变更，请重新进入角色配置');
  if(!field||typeof description!=='string')throw Error('无法编辑酒馆介绍');
  // Use the persona editor's own update, token count and debounced settings save.
  field.value=description;
  field.dispatchEvent(new Event('input',{bubbles:true}));
  if(powerUserSettings.persona_description!==field.value)throw Error('酒馆未接受介绍修改');
  return field.value;
}
async function describeTavern(card){
  await binding.select(card);
  return tavernInfo(context(),{globals:selected_world_info,extra:world_info.charLore,chatKey:METADATA_KEY});
}
const userFiles=tavernFiles(()=>SillyTavern.getContext().getRequestHeaders());
const player=tavernPlayer(webBase(location.hostname));
const ctx=SillyTavern.getContext();
ctx.eventSource.on(ctx.eventTypes.PERSONA_CHANGED,()=>{personaRevision++});
registerMacros(ctx);
let updates;
ctx.eventSource.on(ctx.eventTypes.APP_READY,()=>{
  if(pluginId==='gameHelperRe')updates=mountUpdates(context,saveSettings,launcher.panel);
  void install().catch(e=>toastr.error(e.message));
  if(player.restore())openGame();
});
const button=document.createElement('div');
button.className='list-group-item flex-container flexGap5 interactable';
button.id=pluginId+'-entry';
button.tabIndex=0;
button.setAttribute('role','button');
button.innerHTML='<div class="fa-solid fa-dice-d20 extensionsMenuExtensionButton"></div><span></span>';
button.lastElementChild.textContent=displayName+(pluginId.endsWith('_debug')?'_debug':'');
function showGame(){
  launcher.close();
  player.open();
  void binding.select().catch(e=>toastr.error(e.message));
}
// A minimized frame still holds its preferences and can finish pending writes.
let mounted=false;
function openGame(){
  if(mounted||!navigator.locks)return showGame();
  navigator.locks.request(pluginId+':player',{mode:'shared',ifAvailable:true},async lock=>{
    if(!lock)throw Error('正在重置插件数据，请稍后再试');
    if(mounted)return showGame();
    showGame();
    mounted=true;
    await new Promise(resolve=>window.addEventListener('pagehide',resolve,{once:true}));
    mounted=false;
  }).catch(e=>toastr.error(e.message));
}
export const launcher=launcherFor(pluginId,openGame);
button.onclick=openGame;
window.addEventListener('message',handleMessage);
button.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();button.click()}};
document.querySelector('#extensionsMenu').append(button);

async function generate({params,assemble},payload,port,signal,debug,progress,extended){
  const body={...params,messages:payload.messages,tools:payload.tools,tool_choice:payload.tools?.length?'auto':undefined,n:1,
    stream:Boolean(payload.stream&&params.stream)};
  // Only generation controls, never provider URLs, headers, credentials or raw preset data.
  const settings=generationSettings(body);
  if(debug)port.postMessage({type:'generationSettings',settings});
  const res=await fetchGeneration('/api/backends/chat-completions/generate',{
    method:'POST',headers:SillyTavern.getContext().getRequestHeaders(),
    body:JSON.stringify(body),signal,
  },debug&&extended&&((request)=>port.postMessage({type:'observedRequest',request})),{assemble,tavern:params.messages});
  if(res.ok)progress?.('connected');
  const result=await readGeneration(res,text=>port.postMessage({type:'text',text}),progress,
    extended?text=>port.postMessage({type:'thinking',text}):undefined,
    extended?calls=>port.postMessage({type:'toolPreview',calls}):undefined);
  return {...result,status:res.status};
}

// This belongs to the signed-in tavern profile, never to a save or attachment.
async function sessionGrant(value){
  const ctx=context();
  const name=pluginId+'.session';
  if(value!==undefined){
    if(value&&!/^gh1\.[\w-]+$/.test(value))throw Error(`无效的${displayName}登录凭据`);
    if(value)ctx.extensionSettings[name]=value;
    else delete ctx.extensionSettings[name];
    await saveSettings();
  }
  return ctx.extensionSettings[name]||'';
}
async function formatStory({text,depth,isEdit,card,forPrompt}){
  if(card)binding.verify(card);
  if(forPrompt)return promptStory(text,[{start:0,end:text.length,role:'assistant',depth:1}],context()).content;
  return renderStory(text,{depth,isEdit,characterOverride:context().name2});
}
function handleMessage(event){
  if(!player.accepts(event))return;
  if(event.data?.type==='assa:launcher'&&event.ports[0]){
    event.ports[0].postMessage({enabled:launcher.enabled(event.data.enabled)});
    event.ports[0].close();
    return;
  }
  const port=event.ports[0];
  if(!port)return;
  if(event.data?.type==='assa:pluginUpdate'){
    const {action,value}=event.data;
    const task=updates?updates.run(action,value):Promise.resolve({state:'debug'});
    task.then(value=>port.postMessage({value})).finally(()=>port.close());
    return;
  }
  if(event.data?.type==='assa:music'){
    tavernMusic(event.data).then(value=>port.postMessage({value}),error=>port.postMessage({error:error.message})).finally(()=>port.close());
    return;
  }
  if(event.data?.type==='assa:storage'){
    const task=event.data.action==='formatStory'?formatStory(event.data.value)
      :event.data.action==='session'?sessionGrant(event.data.value)
      :event.data.action==='openingPlayer'?openingPlayer()
      :event.data.action==='editOpeningDescription'?editOpeningDescription(event.data.value)
      :event.data.action==='tavernInfo'?describeTavern(event.data.card)
      :event.data.action==='recoverCharacter'?recoverCharacter(binding,userFiles,event.data)
      :event.data.action==='character'
      ?binding.select(event.data.card)
      :event.data.kind==='tavern'?userFiles(event.data):Promise.reject(Error('仅支持酒馆用户目录'));
    task.then(value=>port.postMessage({value}),e=>port.postMessage({error:e.message,name:e.name})).finally(()=>port.close());
    return;
  }
  if(event.data?.type!=='assa:turn')return;
  const debug=event.data.requestSettings===true;
  const extended=event.data.requestDetails===true;
  const progress=event.data.requestProgress?phase=>port.postMessage({type:'progress',phase}):undefined;
  const abort=new AbortController();
  let phase='render',turn,timer,card;
  function close(){
    if(phase==='closed')return;
    const completed=phase==='complete';
    phase='closed';
    window.removeEventListener('pagehide',close);
    clearTimeout(timer);
    if(!completed)abort.abort();
    port.close();
    turn?.end();
  }
  window.addEventListener('pagehide',close,{once:true});
  port.onmessage=async({data:{type,payload,timeout}})=>{
    if(type==='cancel')return close();
    if(type!==phase)return;
    phase='busy';
    clearTimeout(timer);
    timer=setTimeout(close,timeout);
    try{
      if(type==='render'){
        card=await binding.select(payload.card);
        if(!card)throw Error('请在酒馆选择单个角色');
        turn=await render(payload,abort.signal);
        if(abort.signal.aborted)return turn.end();
        binding.verify(card);
        phase='generate';
        port.postMessage({...turn.rendered,card,promptRegex:payload.promptRegex===true});
      }else{
        binding.verify(card);
        const result=await generate(turn,payload,port,abort.signal,debug,progress,extended);
        if(abort.signal.aborted)return;
        port.postMessage(result);
        phase='complete';
        close();
      }
    }catch(error){
      port.postMessage({error:error.message});
      close();
    }
  };
}
