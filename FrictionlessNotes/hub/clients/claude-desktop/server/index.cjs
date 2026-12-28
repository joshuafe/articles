"use strict";
// Local MCP stdio to a single stateless MCP server. No filesystem or dependencies.
const { once } = require("node:events");
const endpoint = "https://zxslnlhnfsaglobsfodn.supabase.co/functions/v1/mcp";
const maxRequest = 400000;
const maxResponse = 4 * 1024 * 1024;
const read = ["now","search","fetch","list_plan","resume_project"];
const contribute = [...read, "remember","capture","update_step","add_target","add_steps","propose"];

function connector(key, send = globalThis.fetch) {
  if (!/^fpm_claude_[a-f0-9]{48}$/.test(key)) throw Error("Expected a scoped Claude key.");
  let protocol, permitted;
  async function post(msg) {
    const headers = {
      "Authorization": "Bearer " + key,
      "Accept": "application/json, text/event-stream",
      "Content-Type": "application/json",
    };
    if (protocol) headers["MCP-Protocol-Version"] = protocol;
    const body = JSON.stringify(msg);
    if (body.length > maxRequest || body.includes(key)) throw Error();
    const response = await send(endpoint, {
      method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(25000),
    });
    if (response.status === 401 || response.status === 403) throw Error("access");
    if (!Object.hasOwn(msg, "id") && [202, 204].includes(response.status)) return;
    if (response.status !== 200 || !response.body) throw Error();
    const chunks = [];
    let total = 0;
    for await (const part of response.body) {
      total += part.length;
      if (total > maxResponse) throw Error();
      chunks.push(part);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (result?.jsonrpc !== "2.0" || result.id !== msg.id ||
        Object.hasOwn(result,"error") === Object.hasOwn(result,"result") ||
        JSON.stringify(result).includes(key)) throw Error();
    return result;
  }
  return async function dispatch(msg) {
    const request = msg && Object.hasOwn(msg, "id");
    const id = request && (typeof msg.id === "string" || Number.isSafeInteger(msg.id)) ? msg.id : null;
    const fail = (code,message) => ({jsonrpc:"2.0",id,error:{code,message}});
    if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string" || (request && id === null))
      return fail(-32600,"Invalid MCP request.");
    if (!request) {
      // No responses for notifications. Do not accept writes without request IDs.
      if (permitted && msg.method.startsWith("notifications/")) await post(msg).catch(()=>{});
      return;
    }
    try {
      if (msg.method === "initialize") {
        permitted = protocol = undefined;
        const reply = await post(msg);
        const version = reply?.result?.protocolVersion;
        if (reply?.result?.serverInfo?.name !== "frictionless-pm" || !/^\d{4}-\d\d-\d\d$/.test(version)) throw Error();
        protocol = version;
        // A legacy Claude credential has the same prefix. Reject it before any
        // calls that can read private project content or change the ledger.
        const listing = await post({jsonrpc:"2.0",id:"fpm-scope",method:"tools/list",params:{}});
        const names = new Set(listing?.result?.tools?.map(t=>t.name));
        if (![read,contribute].some(all=>names.size===all.length && all.every(n=>names.has(n))))
          throw Error("access");
        permitted = names;
        return reply;
      }
      if (!permitted) return fail(-32002,"Initialize Frictionless PM first.");
      if (msg.method === "tools/call" && !permitted.has(msg.params?.name))
        return fail(-32602,"This tool is unavailable for the current key.");
      return await post(msg);
    } catch (err) {
      return fail(-32000,err?.message==="access" ? "Use a new scoped Claude access key." :
        "Could not verify the hub response. Check pending writes before retrying.");
    }
  };
}

async function serve(input, output, dispatch) {
  let pending = "";
  input.setEncoding("utf8");
  for await (const chunk of input) {
    pending += chunk;
    let newline;
    while ((newline = pending.indexOf("\n")) >= 0) {
      if (newline > maxRequest) throw Error();
      const line = pending.slice(0,newline).trim();
      pending = pending.slice(newline + 1);
      if (!line) continue;
      let reply;
      try { reply = await dispatch(JSON.parse(line)); }
      catch { reply = {jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid JSON."}}; }
      if (reply && !output.write(JSON.stringify(reply)+"\n")) await once(output,"drain");
    }
    if (pending.length > maxRequest) throw Error();
  }
}

async function main(){
  const key = process.env.FPM_CLAUDE_KEY?.trim();
  delete process.env.FPM_CLAUDE_KEY;
  await serve(process.stdin,process.stdout,connector(key));
}

if (require.main === module) main().catch(()=>{
  console.error("Check the Frictionless PM extension settings and Claude access key.");
  process.exitCode = 1;
});
module.exports={connector,serve};
