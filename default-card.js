const name='gameHelperRe';
function find(cards){
  return cards.find(c=>c.avatar===name+'.png')??cards.find(c=>c.name===name);
}

// Run after the tavern finished loading its character list. Never overwrite an existing card.
export function defaultCard(context,request=fetch,locks=navigator.locks,worldInfo){
  let pending;
  async function ensure(){
    const ctx=context();
    if(find(ctx.characters))return find(ctx.characters);
    // A second tab may have installed the card while this one waited for the lock.
    const list=await request('/api/characters/all',{method:'POST',headers:ctx.getRequestHeaders(),body:'{}'});
    if(!list.ok)throw Error('无法读取酒馆角色列表');
    if(!find(await list.json())){
      const icon=await request(new URL('./gameHelperRe.png',import.meta.url));
      if(!icon.ok)throw Error('无法读取 默认角色卡头像');
      const template=await request(new URL('./default-card.json',import.meta.url));
      if(!template.ok)throw Error('无法读取默认角色卡模板');
      const {alternate_greetings,extraBooks,...fields}=await template.json();
      const form=new FormData();
      for(const [key,value] of Object.entries(fields))form.set(key,value);
      for(const text of alternate_greetings)form.append('alternate_greetings',text);
      form.set('ch_name',name);
      form.set('avatar',await icon.blob(),name+'.png');
      const res=await request('/api/characters/create',{method:'POST',
        headers:ctx.getRequestHeaders({omitContentType:true}),body:form});
      if(!res.ok)throw Error('无法创建 默认角色卡');
      if(extraBooks.length){
        const lore=worldInfo().charLore??=[];
        const existing=lore.find(row=>row.name===name);
        if(existing)existing.extraBooks=[...new Set([...existing.extraBooks,...extraBooks])];
        else lore.push({name,extraBooks});
        ctx.saveSettingsDebounced();
      }
    }
    await ctx.getCharacters();
    const card=find(context().characters);
    if(!card)throw Error('酒馆未加载默认角色卡，请刷新酒馆');
    return card;
  }
  return ()=>{
    const existing=find(context().characters);
    if(existing)return Promise.resolve(existing);
    return pending??=(locks?locks.request('gameHelper:install',ensure):ensure()).finally(()=>{pending=null});
  };
}

export function tavernInfo(ctx,{globals,extra,chatKey}){
  const card=ctx.characters[ctx.characterId];
  const file=card?.avatar?.replace(/\.[^/.]+$/,'');
  const books=[...globals,card?.data?.extensions?.world,
    ...extra?.find(entry=>entry.name===file)?.extraBooks??[],
    ctx.chatMetadata?.[chatKey],ctx.powerUserSettings.persona_description_lorebook];
  const cardName=card===find(ctx.characters)?'':card?.name||card?.avatar||'';
  return {cardName,preset:ctx.chatCompletionSettings.preset_settings_openai,
    model:ctx.getChatCompletionModel(),books:[...new Set(books.filter(Boolean))]};
}
