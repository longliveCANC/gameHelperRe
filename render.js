import {setUserName,saveSettingsDebounced} from '/script.js';
import {cancelDebounce} from '/scripts/utils.js';
import {promptStory} from './story.js';
import {historyLayout} from './history-layout.js';
import {worldSlots} from './placements.js';
import {extension_prompt_roles as roles,parseMesExamples,isGenerating,extension_prompt_types as positions,
  depth_prompt_depth_default,depth_prompt_role_default,getExtensionPromptRoleByName} from '/script.js';
import {inject_ids as ids} from '/scripts/constants.js';
import {newWorldInfoEntryTemplate,world_info_position,world_info_include_names,wi_anchor_position} from '/scripts/world-info.js';
import {persona_description_positions as personaPositions} from '/scripts/power-user.js';
import {createGenerationParameters,prepareOpenAIMessages,setOpenAIMessages,setOpenAIMessageExamples} from '/scripts/openai.js';
import {MacrosParser} from '/scripts/macros.js';
import {bindLastUserMessage,expandLegacy} from './macros.js';
import {shared} from './shared.js';

export async function render({persona,history,ranges,bounds,timing,lastUserMessage,variables,reserve=[],tools,placements=[]},signal){
  signal.throwIfAborted();
  let ctx=SillyTavern.getContext();
  if(shared.rendering||isGenerating())throw Error('酒馆正在生成，请稍后再试');
  if(ctx.mainApi!=='openai')throw Error('请在酒馆选择聊天补全接口');
  const character=ctx.characters[ctx.characterId];
  if(!character||ctx.groupId)throw Error('请在酒馆选择单个角色');
  const settings=ctx.chatCompletionSettings,source=settings.chat_completion_source;
  const model=ctx.getChatCompletionModel();
  if(!model)throw Error('请在酒馆选择模型');
  if(['claude','makersuite','vertexai','cohere'].includes(source))
    throw Error('请使用兼容 OpenAI Chat Completions 的酒馆连接');
  const prompts=ctx.extensionPrompts;
  const saved={...prompts};
  const latest=lastUserMessage??history.findLast(m=>m.role==='user')?.content;
  if(typeof latest!=='string')throw Error('酒馆未收到本轮玩家消息');
  let restoreMessage=bindLastUserMessage(ctx,MacrosParser,latest);
  const originalCalling=settings.function_calling;
  const {eventSource,eventTypes}=ctx;
  // The private turn port owns the generation until its response, timeout or cancellation.
  function end(){
    shared.rendering=false;
    void eventSource.emit(eventTypes.GENERATION_ENDED,ctx.chat.length);
  }
  let ready=false;
  shared.rendering=true;
  shared.snapshot=variables;
  const originalName=ctx.name1,originalBio=ctx.powerUserSettings.persona_description;
  try{
    if(persona){
      setUserName('玩家们',{toastPersonaNameChange:false});
      cancelDebounce(saveSettingsDebounced);
      ctx.powerUserSettings.persona_description=persona;
      ctx=SillyTavern.getContext();
    }
    // Isolate the open chat before listeners install prompts for this generation.
    for(const key of Object.keys(prompts))delete prompts[key];
    await eventSource.emit(eventTypes.GENERATION_STARTED,'normal',{signal},false);
    signal.throwIfAborted();
    await eventSource.emit(eventTypes.GENERATION_AFTER_COMMANDS,'normal',{signal},false);
    signal.throwIfAborted();
    const records=historyLayout({history,ranges,bounds,timing},(text,parts)=>promptStory(text,parts,ctx));
    const processed=records.current;
    if(processed.action!==undefined&&processed.action!==latest){
      restoreMessage();
      restoreMessage=bindLastUserMessage(ctx,MacrosParser,processed.action);
    }
    // Prompt budgeting uses the global setting. Do not persist changes to the tavern preset.
    settings.function_calling=true;
    const world=[...placements,...records.placements];
    const slots=worldSlots(ctx,world,{template:newWorldInfoEntryTemplate,positions:world_info_position,roles});
    for(const [key,items] of slots.outlets)
      ctx.setExtensionPrompt(ids.CUSTOM_WI_OUTLET(key),items.join('\n'),positions.NONE,0);
    const card=ctx.getCharacterCardFields();
    const entries=[{is_user:true,name:ctx.name1,mes:processed.content,extra:{}}];
    ctx.setExtensionPrompt('2_floating_prompt','',positions.IN_PROMPT,0);
    const depth=character.data?.extensions?.depth_prompt;
    ctx.setExtensionPrompt(ids.DEPTH_PROMPT,card.charDepthPrompt||'',positions.IN_CHAT,
      depth?.depth??depth_prompt_depth_default,false,getExtensionPromptRoleByName(depth?.role??depth_prompt_role_default));
    const pu=ctx.powerUserSettings;
    if(pu.persona_description_position===personaPositions.AT_DEPTH)
      ctx.setExtensionPrompt('PERSONA_DESCRIPTION',card.persona,positions.IN_CHAT,pu.persona_description_depth,true,pu.persona_description_role);
    const scan=[world_info_include_names?ctx.name1+': '+records.scan:records.scan];
    const budget=settings.openai_max_context-settings.openai_max_tokens;
    const reserved=await ctx.getTokenCountAsync(JSON.stringify({reserve,tools,placements:world,records:records.direct}));
    if(reserved>=budget)throw Error('历史、引擎状态和工具超过酒馆上下文预算');
    function sameChat(){
      const active=SillyTavern.getContext();
      return !active.groupId&&active.characterId===ctx.characterId&&active.chatId===ctx.chatId;
    }
    const canScan=()=>!signal.aborted&&!isGenerating()&&sameChat();
    function checkScan(){
      signal.throwIfAborted();
      if(!canScan())throw Error('酒馆正在生成或已切换聊天，请稍后重试');
    }
    checkScan();
    const wi=await slots.scan(()=>ctx.getWorldInfoPrompt(scan,budget-reserved,false,{
      personaDescription:card.persona,characterDescription:card.description,
      characterPersonality:card.personality,characterDepthPrompt:card.charDepthPrompt,
      scenario:card.scenario,creatorNotes:card.creatorNotes,trigger:'normal',
    }),canScan);
    checkScan();
    if(slots.note){
      const meta=ctx.chatMetadata??{};
      const note=saved['2_floating_prompt'];
      const original=note?.value||meta.note_prompt||'';
      const combined=[...wi.anBefore,original,...wi.anAfter].filter(Boolean).join('\n');
      const position=meta.note_position??note?.position;
      ctx.setExtensionPrompt('2_floating_prompt',combined,
        [positions.IN_CHAT,positions.BEFORE_PROMPT].includes(position)?position:positions.IN_PROMPT,
        meta.note_depth??note?.depth??0,false,meta.note_role??note?.role??roles.SYSTEM);
    }
    for(const e of wi.worldInfoDepth??[])
      ctx.setExtensionPrompt(ids.CUSTOM_WI_DEPTH_ROLE(e.depth,e.role),e.entries.join('\n'),positions.IN_CHAT,e.depth,false,e.role);
    for(const [key,items] of Object.entries(wi.outletEntries??{}))
      ctx.setExtensionPrompt(ids.CUSTOM_WI_OUTLET(key),items.join('\n'),positions.NONE,0);
    const examples=parseMesExamples(card.mesExamples||'',false);
    for(const e of wi.worldInfoExamples??[]){
      const example=slots.isMarker(e.content)?ctx.name2+': '+e.content:ctx.substituteParams(e.content);
      const extra=parseMesExamples(example,false);
      if(e.position===wi_anchor_position.before)examples.unshift(...extra);
      else examples.push(...extra);
    }
    // Remember only positions actually present before a preset replaces the chat.
    const input={
      name2:ctx.name2,charDescription:card.description,charPersonality:card.personality,
      scenario:card.scenario,worldInfoBefore:wi.worldInfoBefore,worldInfoAfter:wi.worldInfoAfter,
      extensionPrompts:prompts,bias:'',type:'normal',quietPrompt:'',cyclePrompt:'',
      systemPromptOverride:card.system,jailbreakPromptOverride:card.jailbreak,
      messages:setOpenAIMessages(entries),messageExamples:setOpenAIMessageExamples(examples),
    };
    let prompt;
    const readyEvent=eventTypes.CHAT_COMPLETION_PROMPT_READY;
    eventSource.makeFirst(readyEvent,slots.remember);
    try{[prompt]=await prepareOpenAIMessages(input,false)}
    finally{eventSource.removeListener(readyEvent,slots.remember)}
    signal.throwIfAborted();
    slots.remember({chat:prompt});
    const data={prompt};
    await eventSource.emit(eventTypes.GENERATE_AFTER_DATA,data,false);
    signal.throwIfAborted();
    const {generate_data:params}=await createGenerationParameters({...settings,function_calling:true,n:1},model,'normal',data.prompt);
    signal.throwIfAborted();
    slots.remember({chat:params.messages});
    await eventSource.emit(eventTypes.CHAT_COMPLETION_SETTINGS_READY,params);
    signal.throwIfAborted();
    // Listeners can replace the entire array. Only expand AIRP slots after tavern templates finish.
    const {messages}=params;
    if(!Array.isArray(messages)||!messages.some(m=>m.role==='user'))throw Error('酒馆预设未保留玩家输入，请检查聊天历史与上下文长度');
    const expand=pu.experimental_macro_engine?null:text=>expandLegacy(text,variables);
    const layout=slots.separate(messages,expand);
    const rendered=records.insert(layout.messages);
    const fixed=await ctx.getTokenCountAsync(JSON.stringify({reserve,tools}));
    async function checkBudget(messages){
      if(await ctx.getTokenCountAsync(JSON.stringify(messages))>budget-fixed)
        throw Error('酒馆上下文空间不足，请提高上限或精简预设');
      signal.throwIfAborted();
    }
    await checkBudget(rendered);
    if(!sameChat()||ctx.getChatCompletionModel()!==model||
      settings.chat_completion_source!==source||params.model!==model||params.chat_completion_source!==source)
      throw Error('酒馆角色或模型已切换，请重新提交');
    async function assemble(processed,complete){
      if(JSON.stringify(processed)===JSON.stringify(layout.tavern))return complete;
      const rebuilt=layout.rebuild(processed);
      if(!rebuilt)return complete;
      const result=records.insert(rebuilt);
      await checkBudget(result);
      return records.insert(result,reserve);
    }
    ready=true;
    return {params:{...params,messages:layout.tavern},end,assemble,rendered:{messages:rendered,model,source,placed:placements.length}};
  }finally{
    for(const key of Object.keys(prompts))delete prompts[key];
    Object.assign(prompts,saved);
    shared.snapshot=undefined;
    if(persona){
      if(ctx.powerUserSettings.persona_description===persona)ctx.powerUserSettings.persona_description=originalBio;
      if(SillyTavern.getContext().name1==='玩家们')setUserName(originalName,{toastPersonaNameChange:false});
    }
    settings.function_calling=originalCalling;
    restoreMessage();
    if(!ready)end();
  }
}
