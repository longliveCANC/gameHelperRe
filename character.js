// Character indices change when the tavern sorts or reloads its list.
// Keep only public card metadata. Never select by display name or open a specific chat.
function describe(character){
  if(!character?.avatar||character.avatar==='none')return null;
  return {avatar:character.avatar,name:character.name||character.avatar,created:character.create_date||null};
}

export function characterBinding(context,busy,fallback){
  let switching;
  function current(){
    const ctx=context();
    return ctx.groupId?null:describe(ctx.characters[ctx.characterId]);
  }
  function verify(card){
    const active=current();
    if(!card||active?.avatar!==card.avatar||active.created!==card.created)
      throw Error('酒馆角色已切换，请重新载入存档');
  }
  function locate(card,candidates){
    const index=candidates.findIndex(c=>c&&c.avatar===card.avatar&&(!card.created||c.created===card.created));
    if(index>=0||!card.created)return index;
    // Renames keep the creation date. Multiple matches are not proof of loss.
    const matches=candidates.flatMap((c,i)=>c?.created===card.created?[i]:[]);
    if(matches.length>1)throw Error('有多张角色卡与「'+card.name+'」匹配，请在酒馆核对原卡后重试');
    return matches[0]??-1;
  }
  function requireMissing(card){
    const candidates=context().characters.map(describe);
    if(!card||locate(card,candidates)>=0)throw Error('原角色卡可用或绑定已变化，请重新载入存档');
    if(busy())throw Error('酒馆正在生成或编辑，请稍后重试');
    return candidates.filter(Boolean);
  }
  async function recover(card,replacement){
    if(switching)await switching;
    const choices=requireMissing(card);
    if(replacement===undefined)return choices;
    const target=choices.find(c=>c.avatar===replacement.avatar&&c.created===replacement.created&&c.name===replacement.name);
    if(!target)throw Error('所选角色卡已变化，请重新选择');
    const selected=await select(target);
    requireMissing(card);
    verify(target);
    return selected;
  }
  async function select(card){
    if(switching)await switching;
    if(!card){
      const active=current();
      if(active||!fallback)return active;
      card=describe(await fallback());
      if(switching)await switching;
      if(current())return current();
    }
    const {characters}=context();
    const candidates=characters.map(describe);
    const index=locate(card,candidates);
    if(index<0)throw new DOMException('找不到角色卡「'+(card.name||card.avatar)+'」，请在设置中恢复','MissingTavernCard');
    const target=candidates[index];
    if(current()?.avatar!==target.avatar){
      if(busy())throw Error('酒馆正在生成或编辑，请结束后再切换角色');
      switching=context().selectCharacterById(index,{switchMenu:false});
      try{
        await switching;
        verify(target);
      }finally{switching=null}
    }
    return current();
  }
  return {select,verify,recover};
}

export async function recoverCharacter(binding,userFiles,{id,card,replacement}){
  const save=await userFiles({action:'read',id});
  const bound=save?._tavernCard;
  if(!card||!bound||bound.avatar!==card.avatar||bound.created!==card.created)
    throw Error('存档绑定已变化，请重新载入');
  const result=await binding.recover(bound,replacement);
  if(replacement===undefined)return result;
  const previous=save._webUpdated;
  save._tavernCard=result;
  save._webUpdated=Math.max(Date.now(),previous+1);
  await userFiles({action:'write',id,save,previous});
  return result;
}
