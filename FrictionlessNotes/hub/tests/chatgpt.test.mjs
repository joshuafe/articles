import {setup} from './db.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('private assistant connection reuses the ledger and never issues a bearer',async t=>{
  const {db,one}=await setup();
  t.after(()=>db.close());
  const ask=async(op,a={})=>(await one('select fpm_admin.chatgpt($1,$2::jsonb) as result',[op,JSON.stringify(a)])).result;
  for(const role of ['service_role','anon','authenticated']){
    await db.exec('reset role;set role '+role);
    await assert.rejects(ask('now'),/permission denied/);
  }
  await db.exec('reset role');
  const noWriter=async()=>one("select count(*) as n from api_tokens where name like 'Internal / %'");
  assert.equal((await ask('now')).upcoming.length,1);
  assert.equal((await ask('resume_project',{project:'Orchard'})).project.name,'Orchard');
  const [row]=await ask('search',{query:'slope'});
  assert.equal((await ask('fetch',{id:row.id})).id,row.id);
  assert.equal((await noWriter()).n,0);
  await assert.rejects(ask('update_step',{id:'slope',done:true}));
  await assert.rejects(ask('update_step',{id:row.id,done:'true'}));
  await assert.rejects(ask('capture',{text:'fpm_example_'+'a'.repeat(48)}));
  await assert.rejects(ask('remember',{text:'hello',locator:'https://example.org/?key=abc'}));
  await assert.rejects(ask('capture',{text:'note',done:true}));
  const task={text:"Check Robin's orchard",project:'Orchard'};
  const r=await ask('capture',task);
  assert.match(r.receipt,/Captured/);
  assert.ok((await ask('capture',task)).duplicate);
  const args={text:'Choose the west gate',kind:'handoff',project:'Orchard',request_key:'keep-1'};
  const note=await ask('remember',args);
  assert.equal((await ask('remember',args)).id,note.id);
  assert.equal((await ask('fetch',{id:note.id})).source,'chatgpt');
  assert.equal((await ask('resume_project',{project:'Orchard'})).memories[0].id,note.id);
  assert.equal((await ask('update_step',{id:row.id,done:true})).done,true);
  assert.ok((await ask('update_step',{id:row.id,done:true})).duplicate);
  assert.equal((await noWriter()).n,1);
  await db.exec("update api_tokens set revoked_at=now() where name like 'Internal / %'");
  await assert.rejects(ask('capture',task),/disabled/);
});
