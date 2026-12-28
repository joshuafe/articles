"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable, PassThrough } = require("node:stream");
const {connector,serve}=require("./server/index.cjs");
const key = "fpm_claude_" + "0".repeat(48);
const init={jsonrpc:"2.0",id:0,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"local-test",version:"1.0.0"}}};
const msg=(id,method,params={})=>({jsonrpc:"2.0",id,method,params});
const call=(id,name,args)=>msg(id,"tools/call",{name,arguments:args});
const tools=["now","list_plan","search","fetch","resume_project"];
function fake(record, names=tools, answer){
  return async(url,options)=>{
    const m=JSON.parse(options.body);
    record.push({url,options,m});
    if(m.method.startsWith("notifications/"))return new Response(null,{status:202});
    let result;
    if(m.method==="initialize")result={serverInfo:{name:"frictionless-pm",version:"0.2.1"},protocolVersion:"2025-11-25"};
    else if(m.method==="tools/list")result={tools:names.map(name=>({name}))};
    else if(answer)return answer(m);
    else result={content:[{type:"text",text:"Meeting notes"}]};
    return Response.json({jsonrpc:"2.0",id:m.id,result});
  };
}

test("stdio handles fragmented requests, notifications, string IDs and scoped HTTPS",async()=>{
  const sent=[],out=new PassThrough();
  const input=[init,{jsonrpc:"2.0",method:"notifications/initialized"},msg("list","tools/list"),
    call("find","search",{query:"meeting"}),call(4,"remember",{text:"forbidden"})].map(m=>JSON.stringify(m)+"\n").join("");
  let text="";out.on("data",c=>text+=c);
  await serve(Readable.from([input.slice(0,11),input.slice(11)]),out,connector(key,fake(sent)));
  const responses=text.trim().split("\n").map(s=>JSON.parse(s));
  assert.deepEqual(responses.map(m=>m.id),[0,"list","find",4]);
  assert.equal(responses[2].result.content[0].text,"Meeting notes");
  assert.equal(responses[3].error.code,-32602);
  assert.equal(sent.filter(row=>row.m.method==="tools/call").length,1);
  assert.equal(sent.at(-1).options.headers["MCP-Protocol-Version"],"2025-11-25");
  for(const row of sent){
    assert.equal(row.url,"https://zxslnlhnfsaglobsfodn.supabase.co/functions/v1/mcp");
    assert.equal(row.options.headers.Authorization,"Bearer "+key);
    assert.equal(row.options.redirect,"error");
    assert.equal(row.options.method,"POST");
    assert.ok(!row.options.body.includes(key));
  }
  assert.ok(!text.includes(key));
});
test("stops legacy and foreign credentials before private calls", async()=>{
  for(const wrong of ["",undefined,key.replace("claude","mac"),key.replace("claude","siri")])
    assert.throws(()=>connector(wrong));
  const sent=[],dispatch=connector(key,fake(sent,["capture","list_plan","now"]));
  assert.equal((await dispatch(init)).error.code,-32000);
  assert.equal((await dispatch(call(1,"capture",{text:"no"}))).error.code,-32002);
  assert.equal(sent.length,2);
});
test("checked contributor calls are attempted once, with response and error redaction", async()=>{
  const names=[...tools,"capture","update_step","remember","propose","add_steps","add_target"];
  for(const answer of [
    ()=>Response.redirect("https://example.invalid/",302),
    ()=>Response.json({jsonrpc:"2.0",id:9,result:{secret:key}}),
    ()=>Response.json({jsonrpc:"2.0",id:999,result:{}}),
    ()=>{throw Error(key)},
    ()=>new Response(key,{status:401}),
  ]){
    const sent=[],dispatch=connector(key,fake(sent,names,answer));
    assert.ok((await dispatch(init)).result);
    const reply=await dispatch(call(9,"remember",{text:"one note"}));
    assert.equal(reply.error.code,-32000);
    assert.ok(!JSON.stringify(reply).includes(key));
    assert.equal(sent.filter(row=>row.m.method==="tools/call").length,1);
  }
});
test("the actual built Edge handler serves search through the stdio bridge", {
  skip: !require("node:fs").existsSync(require("node:path").resolve(__dirname,"../../dist/mcp.js"))
},async t=>{
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old;delete globalThis.Deno});
  let handler;
  globalThis.Deno={env:{get:k=>({SUPABASE_URL:"https://test.invalid",SUPABASE_SERVICE_ROLE_KEY:"fake"})[k]},serve:fn=>handler=fn};
  globalThis.fetch=async (url,opts)=>{
    const u=new URL(url);
    assert.equal(u.host,"test.invalid");
    if(u.pathname.endsWith("/authenticate_token"))
      return Response.json([{id:"test-id",kind:"assistant",trusted:false,memory_access:"read",source:"claude"}]);
    if(u.pathname.endsWith("/settings"))return Response.json([{timezone:"America/New_York"}]);
    if(u.pathname.endsWith("/fpm_search")){
      assert.equal(JSON.parse(opts.body).p_query,"orchard");
      return Response.json([{id:"project:00000000-0000-4000-8000-000000000001",title:"Orchard"}]);
    }
    assert.fail("Unexpected call");
  };
  await import("../../dist/mcp.js");
  const dispatch=connector(key,(url,opts)=>handler(new Request(url,opts)));
  const out=new PassThrough();
  let text="";out.on("data",c=>text+=c);
  await serve(Readable.from([init,call(1,"search",{query:"orchard"})].map(m=>JSON.stringify(m)+"\n")),out,dispatch);
  const results=text.trim().split("\n").map(s=>JSON.parse(s));
  assert.equal(results[0].result.serverInfo.name,"frictionless-pm");
  assert.equal(results[1].result.structuredContent.results[0].title,"Orchard");
});
