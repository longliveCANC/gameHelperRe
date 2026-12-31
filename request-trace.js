// Install before late-loading presets. Ordinary tavern requests pass through untouched.
const controls=['stream','tool_choice','n','temperature','top_p','top_k','max_tokens','frequency_penalty','presence_penalty','seed'];
export function generationSettings(body){
  return Object.fromEntries(controls.filter(key=>body[key]!==undefined).map(key=>[key,body[key]]));
}

export function requestObserver(host){
  const pending=new Map(),original=host.fetch;
  const path='/api/backends/chat-completions/generate',header='x-airp-turn';
  async function send(input,init,{report,layout,complete,signal}){
    if(layout){
      const headers=new Headers(init?.headers??input.headers);
      headers.delete(header);
      init={...init,headers,body:init?.body??await input.clone().text()};
    }
    let body;
    try{body=JSON.parse(init.body)}catch{
      if(layout)throw Error('酒馆插件改写了请求格式，无法合并引擎内容');
      return original.call(this,input,init);
    }
    if(layout){
      if(!Array.isArray(body?.messages))throw Error('酒馆插件未保留消息列表');
      body.messages=await layout.assemble(body.messages,complete.messages);
      signal.throwIfAborted();
      if(complete.tools?.length){
        const names=new Set(complete.tools.map(t=>t.function.name));
        const extra=(body.tools??[]).filter(t=>!names.has(t.function?.name));
        body.tools=[...complete.tools,...extra];
        body.tool_choice??=complete.tool_choice;
      }
      init={...init,body:JSON.stringify(body)};
    }
    if(report&&Array.isArray(body?.messages))try{
      const {model,messages,tools}=body;
      report({model,messages,tools,...generationSettings(body)});
    }catch{/* Diagnostics must never block generation. */}
    return original.call(this,input,init);
  }
  function observed(input,init){
    if(!pending.size)return Reflect.apply(original,this,arguments);
    const url=input?.url??input?.href??input;
    if(url===path||host.location&&url===host.location.origin+path){
      // new Request() clones the signal. The private header survives this
      // conversion and is removed before the actual network call.
      const headers=init?.headers??input.headers;
      const key=headers?.get?.(header)??headers?.[header];
      const turn=pending.get(key)??pending.get(init?.signal);
      if(!turn)return Reflect.apply(original,this,arguments);
      pending.delete(turn.signal);
      pending.delete(turn.key);
      return send.call(this,input,init,turn);
    }
    return Reflect.apply(original,this,arguments);
  }
  try{host.fetch=observed}catch{/* If locked, send the already assembled request. */}
  const installed=host.fetch===observed;
  return async function generate(url,init,report,layout){
    if(!installed)return host.fetch(url,init);
    if(host.fetch===observed)layout=undefined;
    if(!report&&!layout)return host.fetch(url,init);
    const {signal}=init;
    let complete,key;
    if(layout){
      complete=JSON.parse(init.body);
      const {tools,tool_choice,...tavern}=complete;
      key=crypto.getRandomValues(new Uint32Array(4)).join('-');
      const headers=init.headers instanceof Headers?Object.fromEntries(init.headers):init.headers;
      init={...init,headers:{...headers,[header]:key},body:JSON.stringify({...tavern,messages:layout.tavern})};
    }
    const turn={report,layout,complete,signal,key};
    pending.set(signal,turn);
    if(key)pending.set(key,turn);
    try{return await host.fetch(url,init)}
    finally{pending.delete(signal);pending.delete(key)}
  };
}
