// Install before late-loading preset scripts wrap fetch. Only the exact signal
// owned by our turn can deliver a snapshot to its private message port.
const controls=['stream','tool_choice','n','temperature','top_p','top_k','max_tokens','frequency_penalty','presence_penalty','seed'];
export function generationSettings(body){
  return Object.fromEntries(controls.filter(key=>body[key]!==undefined).map(key=>[key,body[key]]));
}

export function requestObserver(host){
  const pending=new WeakMap(),original=host.fetch;
  function observed(input,init){
    const capture=pending.get(init?.signal);
    if(capture&&input==='/api/backends/chat-completions/generate'&&typeof init.body==='string'){
      pending.delete(init.signal);
      try{
        const body=JSON.parse(init.body);
        const {model,messages,tools}=body;
        if(Array.isArray(messages))capture({model,messages,tools,...generationSettings(body)});
      }catch{/* Diagnostics must never block generation. */}
    }
    return Reflect.apply(original,this,arguments);
  }
  try{host.fetch=observed}catch{/* A locked fetch leaves the post-processing snapshot unknown. */}
  return async function generate(url,init,report){
    if(!report)return host.fetch(url,init);
    pending.set(init.signal,report);
    try{return await host.fetch(url,init)}
    finally{pending.delete(init.signal)}
  };
}
