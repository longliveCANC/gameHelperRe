import {getRegexedString,regex_placement} from '/scripts/extensions/regex/engine.js';

function applyRules(text,placement,options){
  const base=getRegexedString(text,placement,{depth:options.depth,characterOverride:options.characterOverride,isEdit:options.isEdit});
  return getRegexedString(base,placement,options);
}

export function promptStory(text,ranges,ctx){
  let content='',action,offset=0;
  for(const {role,depth,start,end} of ranges){
    const user=role==='user';
    const value=applyRules(text.slice(start,end),user?regex_placement.USER_INPUT:regex_placement.AI_OUTPUT,
      {isPrompt:true,depth,characterOverride:user?ctx.name1:ctx.name2});
    content+=text.slice(offset,start)+value;
    if(user&&depth===0)action=value;
    offset=end;
  }
  return {content:content+text.slice(offset),action};
}

// The game supplies the AI text and depth. Never borrow a message ID from the open tavern chat.
export function renderStory(text,options){
  return applyRules(text,regex_placement.AI_OUTPUT,{...options,isMarkdown:true});
}
