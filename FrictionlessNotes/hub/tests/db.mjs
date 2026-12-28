import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFile} from 'node:fs/promises';

export async function setup() {
  const db = new PGlite({extensions:{pgcrypto}});
  await db.exec(`CREATE SCHEMA extensions;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;`);
  for (const file of ['20261108000001_ledger','20261108000002_functions','20261228000004_memory','20261228200526_protect_planner_functions','20261228200845_private_client_setup','20261228200950_dashboard_lookup','20261228202007_chatgpt_adapter']) {
    const path = new URL('../supabase/migrations/'+file+'.sql',import.meta.url);
    await db.exec(await readFile(path,'utf8'));
  }
  const one=async (sql,args=[]) => (await db.query(sql,args)).rows[0];
  const rpc=async (name,params={}) => {
    const kv=Object.entries(params);
    const binds=kv.map(([k],i)=>k+' => $'+(i+1)).join(',');
    return (await one('select public.'+name+'('+binds+') as result',kv.map(([,v])=>v))).result;
  };
  const add=async (source,access) => {
    const key = await rpc('create_api_token',{p_name:source,p_kind:'assistant',p_source:source});
    const row = await one('update api_tokens set memory_access=$1 where source=$2 returning id',[access,source]);
    return {id:row.id,key};
  };
  const author=await add('claude','contribute'),reader=await add('copilot','read'),voice=await add('siri','voice'),other=await add('gemini','contribute'),legacy=await add('old','legacy');
  const project=(await one("insert into projects(name,goal,narrative,people) values ('Orchard','Choose site','Compare terrain',array['Robin']) returning id")).id;
  const target=(await one("insert into targets(project_id,title,kind,due) values ($1,'Site inspection','goal','2035-04-07') returning id",[project])).id;
  await db.query("insert into tasks(target_id,text) values ($1,'Measure slope')",[target]);
  await db.query("insert into decisions(code,target_id,question,answer,answered_at) values ('D1',$1,'Why this site?','Afternoon sunlight',now())",[target]);
  await db.query("insert into ideas(project_id,text) values ($1,'Consider wildflowers')",[project]);
  await db.exec("set role service_role");
  return {db,author,reader,voice,other,legacy,project,target,rpc,one};
}
