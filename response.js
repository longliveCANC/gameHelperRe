// SillyTavern 1.19 forwards the body of a streamed request without the upstream MIME type.
// Inspect the first non-whitespace character so a JSON error or fallback is still handled.
export async function readGeneration(res,onText,progress,onThinking,onTools){
  if(!res.ok)throw Error('酒馆模型请求失败 HTTP '+res.status);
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
      if(event.error)throw Error('酒馆模型返回流式错误，请检查连接或上下文长度');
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
  if(response.error)throw Error('酒馆模型返回错误，请检查连接或上下文长度');
  return {response};
}
