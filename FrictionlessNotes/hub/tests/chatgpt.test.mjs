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

test('private briefing separates active proposals from commitments and browses historical ideas', async t=>{
  const {db,one,author}=await setup();
  t.after(()=>db.close());
  const ask=async(op,a={})=>(await one('select fpm_admin.chatgpt($1,$2::jsonb) as result',[op,JSON.stringify(a)])).result;
  await db.exec('reset role');
  const before=await ask('now');
  await db.query(`insert into proposals(kind,source,token_id,change,expires_at)
    select 'add_target','fixture',$1,jsonb_build_object('title','Inspection '||i,
      'kind','goal','due',to_char(current_date+i,'YYYY-MM-DD'),'steps',jsonb_build_array(jsonb_build_object('text','walk'))),
      case when i=0 then now()-interval '1 minute' else now()+interval '7 days' end
      from generate_series(7,0,-1) i`,[author.id]);
  for (let i=0;i<12;i++) await ask('remember',{title:'Idea: Orchard '+i,text:'Try planting trees'});
  await ask('remember',{kind:'idea',title:'Consider pears',text:'Try growing pears'});
  const brief=await ask('now');
  assert.equal(brief.pending_proposals.count,7);
  assert.equal(brief.pending_proposals.items.length,7);
  const top=brief.pending_proposals.items[0];
  assert.equal(top.title,'Inspection 1');
  assert.equal(top.proposed_kind,'goal');
  assert.equal(top.step_count,1);
  assert.ok(top.id && top.expires_at && brief.pending_proposals.first_expiry);
  const detail=await ask('proposal',{id:top.id});
  assert.equal(detail.change.steps[0].text,'walk');
  assert.equal(detail.status,'pending');
  assert.equal(detail.token_id,undefined);
  await assert.rejects(ask('proposal',{id:top.id,action:'accept'}),/full proposal/);
  await assert.rejects(ask('proposal',{id:'Inspection'}),/full proposal/);
  assert.deepEqual(brief.upcoming,before.upcoming);
  assert.equal(brief.latest[0].summary,'Consider pears');
  assert.equal(brief.ideas.count,14);
  assert.equal((await ask('search',brief.ideas.browse)).length,14);
  assert.equal((await ask('search',{kind:'idea',query:'orchard'})).length,6);
  assert.equal((await one('select count(*) n from tasks')).n,1);
  assert.equal((await one("select count(*) n from proposals where status='pending'")).n,8);
  await assert.rejects(ask('accept_proposal',{id:top.id}),/Unsupported operation/);
});
