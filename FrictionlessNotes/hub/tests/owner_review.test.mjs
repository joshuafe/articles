import { setup } from './db.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Only the owner can resolve a specific reviewed new target once', async t => {
  const {db, one, author, project} = await setup();
  t.after(() => db.close());
  const due = '2085-04-05';
  const change = {
    project: 'Orchard', title: 'Fruit harvest', due, kind: 'hard', why: 'Open day',
    steps: [{text:'Pick apples', effort_minutes:40, lead_days:2}, {text:'Open gates', milestone:true, needs_you:true}],
  };
  const propose = async (c, kind='add_target') => (await one(
    "insert into proposals(kind,change,source,token_id) values($1,$2,'example',$3) returning id",
    [kind, JSON.stringify(c), author.id])).id;
  const review = async (id, c, action='accept') => (await one(
    'select fpm_admin.review_target($1,$2::jsonb,$3) as r',[id,JSON.stringify(c),action])).r;

  const id = await propose(change);
  await db.exec("insert into tasks(text) values ('Pick apples')");
  for(const role of ['service_role','anon','authenticated']){
    await db.exec('reset role;set role '+role);
    await assert.rejects(review(id,change),/permission denied/);
  }
  await db.exec('reset role');
  for(const action of [null,'yes','accepted']) await assert.rejects(review(id,change,action),/Specify/);
  for(const c of [null, {}, {...change,steps:[]}, {...change,due:'2085-04-04'}]){
    await assert.rejects(review(id,c),/changed/);
  }
  const expired = await propose(change);
  await db.query("update proposals set expires_at=now()-interval '1 day' where id=$1",[expired]);
  await assert.rejects(review(expired,change),/unexpired/);
  await assert.rejects(review(await propose(change,'change'),change),/pending/);
  for(const partial of [
    {id:project},{title:'\t'},{title:[]},{kind:'none'},{kind:null},{due:'2085-02-30'},{due:'2021-01-01'},
    {project:' '},{steps:[{text:'ok',done:true}]},{steps:[{text:'x',lead_days:-1}]},
    {steps:[{text:'x',needs_you:'false'}]},{steps:[{text:'x',effort_minutes:1.2}]},{steps:[{milestone:true}]},
  ]){
    const bad = {...change,...partial};
    await assert.rejects(review(await propose(bad),bad));
  }
  assert.equal((await one("select count(*) n from targets where title='Fruit harvest'")).n,0);
  const r = await review(id,change);
  assert.equal(r.status,'accepted');
  assert.equal(r.project_id,project);
  assert.equal(r.steps_added,2);
  assert.deepEqual(await one('select title,due::text,kind,why_it_matters from targets where id=$1',[r.target_id]),
    {title:change.title,due,kind:'hard',why_it_matters:change.why});
  assert.deepEqual((await db.query('select text,effort_minutes,lead_days,milestone,needs_you from tasks where target_id=$1 and project_id=$2 order by path_order',[r.target_id,project])).rows,[
    {text:'Pick apples',effort_minutes:40,lead_days:2,milestone:false,needs_you:false},
    {text:'Open gates',effort_minutes:null,lead_days:0,milestone:true,needs_you:true},
  ]);
  assert.equal((await one("select count(*) n from tasks where text='Pick apples' and target_id is null and not done")).n,1);
  assert.equal((await one("select payload from events where entity_id=$1 and kind='accepted'",[id])).payload.target_id,r.target_id);
  await assert.rejects(review(id,change),/pending/);
  await assert.rejects(review(id,change,'reject'),/pending/);
  const duplicate = await propose(change);
  await assert.rejects(review(duplicate,change),/already/);
  assert.equal((await review(duplicate,change,'reject')).status,'rejected');
  assert.equal((await one("select count(*) n from targets where title='Fruit harvest'")).n,1);
  const fresh = {project:'Greenhouse',title:'Sow',effort_minutes:15,due};
  const created = await review(await propose(fresh),fresh);
  assert.equal(created.kind,'goal');
  assert.equal((await one('select name from projects where id=$1',[created.project_id])).name,'Greenhouse');
  assert.deepEqual(await one('select text,effort_minutes from tasks where target_id=$1',[created.target_id]),{text:'Sow',effort_minutes:15});
});
