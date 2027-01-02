// Only forward diagnostic fields. Providers may echo headers or the full request.
function generationError(label,body){
  const details=new Set();
  function collect(value,depth=0){
    if(depth>4||value==null)return;
    if(typeof value==='string'||typeof value==='number'){
      const text=String(value).trim();
      if(text)details.add(text);
    }else if(typeof value==='object'){
      for(const key of ['code','status','type','message','detail','reason','error','request_id']){
        collect(value[key],depth+1);
      }
    }
  }
  collect(body);
  const info=[...details].join(' · ')
    .replace(/https?:\/\/\S+|(?:Bearer|Basic)\s+\S+|\b(?:sk-|AIza)[\w.-]+/gi,'[已隐藏]')
    .replace(/(?:authorization|api[_ -]?key|token|password|secret)["']?\s*[:=]\s*["']?[^"',;\s]+/gi,'[已隐藏]')
    .replace(/\s+/g,' ').slice(0,600);
  const fallback=body?.error===true?'仅收到 error=true，未提供具体原因':'未提供具体原因';
  return Error(label+'：'+(info||fallback));
}

// SillyTavern 1.19 forwards the body of a streamed request without the upstream MIME type.
// Inspect the first non-whitespace character so a JSON error or fallback is still handled.
export async function readGeneration(res,onText,progress,onThinking,onTools){
  if(!res.ok){
    const body=await res.text().catch(()=>'');
    let detail;
    try{detail=JSON.parse(body)}catch{if(!['<','{','['].includes(body.trimStart()[0]))detail=body}
    throw generationError('酒馆模型请求失败 HTTP '+res.status,detail);
  }
  if(!res.body)throw Error('酒馆模型未返回数据');
  let raw='',buffer='',format,thinking=false;
  const encoder=new TextEncoder();
  const data=[];
  for await(const chunk of res.body.pipeThrough(new TextDecoderStream())){
    raw+=chunk;
    if(!format){
      const start=raw.trimStart();
      if(!start)continue;
      format=start.startsWith('{')||start.startsWith('[')?'json':'sse';
      buffer=start;
    }else if(format==='sse')buffer+=chunk;
    if(format!=='sse')continue;
    let remaining=buffer.length;
    const lines=buffer.split('\n');
    buffer=lines.pop();
    for(const row of lines){
      remaining-=row.length+1;
      const line=row.replace(/\r$/,'');
      if(line.startsWith('data:'))data.push(line.slice(5).trimStart());
      if(line||!data.length)continue;
      const value=data.join('\n');
      data.length=0;
      // The proxy may keep the connection open or append keepalives in this chunk.
      if(value==='[DONE]')return {sse:raw.slice(0,raw.length-remaining).trimStart()};
      let event;
      try{event=JSON.parse(value)}catch{throw Error('酒馆模型返回了无效的流式事件')}
      if(event.error)throw generationError('酒馆模型返回流式错误',event);
      const delta=event.choices?.[0]?.delta;
      if(Array.isArray(delta?.tool_calls)&&delta.tool_calls.length)onTools?.(delta.tool_calls);
      const reasoning=delta?.reasoning_content||delta?.reasoning;
      if(typeof reasoning==='string'&&reasoning)onThinking?.(reasoning);
      if(progress){
        if(reasoning&&!thinking){progress('thinking');thinking=true}
        const parts=[reasoning,delta?.content,...(delta?.tool_calls??[]).map(t=>t.function?.arguments)];
        const bytes=encoder.encode(parts.filter(v=>typeof v==='string').join('')).length;
        const usage=event.usage;
        const output=[usage?.completion_tokens,usage?.output_tokens].map(Number).find(n=>Number.isSafeInteger(n)&&n>0);
        if(bytes||output)progress({bytes,output});
      }
      const text=delta?.content;
      if(typeof text==='string'&&text)onText(text);
    }
  }
  if(!format)throw Error('酒馆模型未返回数据');
  if(format==='sse')return {sse:raw.trimStart()};
  let response;
  try{response=JSON.parse(raw)}catch{throw Error('酒馆模型返回的 JSON 不完整')}
  if(response.error)throw generationError('酒馆模型返回错误',response);
  return {response};
}
