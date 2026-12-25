import {displayName} from './project-name.js';
import {shared} from './shared.js';

// Both macro engines normally read the tavern's open chat, not the supplied chatHistory.
// Scope only this macro to one render. Never replace or append to ctx.chat.
export function bindLastUserMessage(ctx,legacy,message){
  const key='lastUserMessage',resolve=()=>message;
  if(ctx.powerUserSettings.experimental_macro_engine){
    const def=ctx.macros.registry.getMacro(key);
    if(!def)throw Error('酒馆缺少 lastUserMessage 宏');
    const original=def.handler;
    def.handler=resolve;
    return ()=>{if(def.handler===resolve)def.handler=original};
  }
  const original=legacy.get(key);
  legacy.registerMacro(key,resolve);
  return ()=>{
    if(legacy.get(key)!==resolve)return;
    if(original===undefined)legacy.unregisterMacro(key);
    else legacy.registerMacro(key,original);
  };
}

export function resolveVariable(state,args){
  let value=state;
  if(!args.length)return '';
  for(const part of args){
    if(!value||typeof value!=='object'||!Object.hasOwn(value,part))return '';
    value=value[part];
  }
  return value==null?'':typeof value==='object'?JSON.stringify(value):String(value);
}

export function registerMacros(ctx){
  if(shared.registered)return;
  ctx.macros.register('assa',{
    description:`${displayName}当前回合的状态与任务`,
    unnamedArgs:1,list:true,exampleUsage:'{{assa::profile::爱丽丝::外貌}}',
    handler:({args})=>resolveVariable(shared.snapshot,args),
  });
  shared.registered=true;
}

// Legacy macro parser has no positional arguments. Expand only our own tokens.
export function expandLegacy(text,variables){
  if(typeof text!=='string')return text;
  return text.replace(/\{\{assa::([^{}]+)\}\}/gi,(_,path)=>resolveVariable(variables,path.split('::').map(v=>v.trim())));
}
