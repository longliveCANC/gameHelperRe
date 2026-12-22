import {promptStory} from './story.js';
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

export async function render({history,ranges,lastUserMessage,variables,reserve,tools,placements=[]}){
  const ctx=SillyTavern.getContext();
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
  shared.rendering=true;
  shared.snapshot=variables;
  try{
    if(ranges?.length){
      const processed=promptStory(history[0].content,ranges,ctx);
      history=[{role:'user',content:processed.content}];
      if(processed.action!==undefined&&processed.action!==latest){
        restoreMessage();
        restoreMessage=bindLastUserMessage(ctx,MacrosParser,processed.action);
      }
    }
    // Prompt budgeting uses the global setting. Do not persist changes to the tavern preset.
    settings.function_calling=true;
    const slots=worldSlots(ctx,placements,{template:newWorldInfoEntryTemplate,positions:world_info_position,roles});
    // Do not copy memory, vectors or depth injections from the open tavern chat.
    for(const key of Object.keys(prompts))delete prompts[key];
    for(const [key,items] of slots.outlets)
      ctx.setExtensionPrompt(ids.CUSTOM_WI_OUTLET(key),items.join('\n'),positions.NONE,0);
    const card=ctx.getCharacterCardFields();
    const entries=history.map(({role,content})=>({
      is_user:role==='user',name:role==='user'?ctx.name1:ctx.name2,mes:content,extra:{},
    }));
    ctx.setExtensionPrompt('2_floating_prompt','',positions.IN_PROMPT,0);
    const depth=character.data?.extensions?.depth_prompt;
    ctx.setExtensionPrompt(ids.DEPTH_PROMPT,card.charDepthPrompt||'',positions.IN_CHAT,
      depth?.depth??depth_prompt_depth_default,false,getExtensionPromptRoleByName(depth?.role??depth_prompt_role_default));
    const pu=ctx.powerUserSettings;
    if(pu.persona_description_position===personaPositions.AT_DEPTH)
      ctx.setExtensionPrompt('PERSONA_DESCRIPTION',card.persona,positions.IN_CHAT,pu.persona_description_depth,true,pu.persona_description_role);
    const scan=entries.map(x=>world_info_include_names?x.name+': '+x.mes:x.mes).reverse();
    const budget=settings.openai_max_context-settings.openai_max_tokens;
    const reserved=await ctx.getTokenCountAsync(JSON.stringify({reserve,tools,placements}));
    if(reserved>=budget)throw Error('引擎状态和工具超过酒馆上下文预算');
    const wi=await slots.scan(()=>ctx.getWorldInfoPrompt(scan,budget-reserved,true,{
      personaDescription:card.persona,characterDescription:card.description,
      characterPersonality:card.personality,characterDepthPrompt:card.charDepthPrompt,
      scenario:card.scenario,creatorNotes:card.creatorNotes,trigger:'normal',
    }));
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
    const [messages]=await prepareOpenAIMessages({
      name2:ctx.name2,charDescription:card.description,charPersonality:card.personality,
      scenario:card.scenario,worldInfoBefore:wi.worldInfoBefore,worldInfoAfter:wi.worldInfoAfter,
      extensionPrompts:prompts,bias:'',type:'normal',quietPrompt:'',cyclePrompt:'',
      systemPromptOverride:card.system,jailbreakPromptOverride:card.jailbreak,
      messages:setOpenAIMessages(entries),messageExamples:setOpenAIMessageExamples(examples),
    },false);
    if(!messages?.some(m=>m.role==='user'))throw Error('酒馆预设未保留玩家输入，请检查聊天历史与上下文长度');
    slots.replace(messages);
    if(!pu.experimental_macro_engine)for(const m of messages)m.content=expandLegacy(m.content,variables);
    // Keep mandatory prompts and the current action. Trim oldest complete pairs only.
    const fixed=placements.length?await ctx.getTokenCountAsync(JSON.stringify({reserve,tools})):reserved;
    let remaining=history.length-1;
    while(await ctx.getTokenCountAsync(JSON.stringify(messages))>budget-fixed){
      const i=messages.findIndex((m,j)=>m.role==='user'&&messages[j+1]?.role==='assistant'&&
        history.some((h,k)=>h.role==='user'&&h.content===m.content&&history[k+1]?.content===messages[j+1].content));
      if(remaining<2||i<0||!messages.slice(i+2).some(m=>m.role==='user'))
        throw Error('酒馆上下文空间不足，请提高上限或精简预设');
      messages.splice(i,2);
      remaining-=2;
    }
    if(SillyTavern.getContext().characterId!==ctx.characterId||ctx.getChatCompletionModel()!==model||
      settings.chat_completion_source!==source)throw Error('酒馆角色或模型已切换，请重新提交');
    const {generate_data}=await createGenerationParameters({...settings,function_calling:true},model,'normal',messages);
    return {params:generate_data,rendered:{messages:generate_data.messages,model,source,placed:placements.length}};
  }finally{
    for(const key of Object.keys(prompts))delete prompts[key];
    Object.assign(prompts,saved);
    shared.snapshot=undefined;
    settings.function_calling=originalCalling;
    shared.rendering=false;
    restoreMessage();
  }
}
