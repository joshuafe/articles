import assert from 'node:assert/strict';
import test from 'node:test';
import {setup} from './db.mjs';

test('idea search combines native ideas, titled notes and explicit ideas',async t=>{
  const {db,author,reader,project,rpc,one}=await setup();
  t.after(()=>db.close());
  const save=delta=>rpc('fpm_remember',{p_token:author.id,p_title:'Idea: Meadow',
    p_text:'More wildflowers for bees',p_kind:'note',p_evidence:'assistant_summary',p_project:project,...delta});
  const search=(q='*',extra={})=>rpc('fpm_search',{p_query:q,p_kind:'idea',...extra});
  const old=await save({});
  const args={p_kind:'idea',p_title:'Pollinator path',p_text:'Try wildflowers along the path',
    p_key:'path-1',p_project:null};
  const saved=await save(args);
  await save({p_title:'Notes on the idea: Meadow'});
  await save({p_kind:'fact'});
  await t.test('returns each source once and keeps the original kind for corrections',async()=>{
    for(const results of [await search(),await search('wildflowers')]){
      assert.equal(results.length,3);
      assert.ok(results.some(r=>r.id.startsWith('idea:') && r.kind==='idea'));
      assert.ok(results.some(r=>r.id===old.id && r.kind==='note' && r.source==='claude'));
      assert.ok(results.some(r=>r.id===saved.id && r.kind==='idea' && !r.project));
    }
    assert.equal((await search('wildflowers',{p_kind:'note'})).length,2);
    assert.equal((await search('wildflowers',{p_kind:null})).length,5);
    assert.equal((await search('*',{p_project:'Orchard'})).length,2);
    assert.equal((await search('wildflowers',{p_project:project})).length,2);
    await assert.rejects(search('*',{p_project:'Missing'}),/exact project/);
    await assert.rejects(search('*',{p_kind:null}),/keywords/);
    await assert.rejects(search('*',{p_kind:'note'}),/keywords/);
    await assert.rejects(search('!!!'),/keywords/);
  });
  await t.test('existing permissions, retry semantics and task boundaries still hold',async()=>{
    assert.equal(saved.kind,'idea');
    assert.deepEqual(await save(args),{...saved,duplicate:true});
    await assert.rejects(save({...args,p_token:reader.id}));
    await assert.rejects(save({p_kind:'unknown'}),/memories_kind_check/);
    assert.equal((await one('select count(*) n from ideas')).n,1);
    assert.equal((await one('select count(*) n from tasks')).n,1);
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(search(),/permission denied/);
    }
    await db.exec('set role service_role');
  });
  await t.test('replacement hides stale notes from browse and keyword search but leaves them fetchable',async()=>{
    const revision=await save({p_title:'idea: Meadow',p_text:'Alternate planting',
      p_supersedes:old.id.split(':')[1]});
    assert.equal((await search('bees')).length,0);
    assert.ok(!(await search()).some(r=>r.id===old.id));
    assert.equal((await search('planting'))[0].id,revision.id);
    assert.equal((await rpc('fpm_fetch',{p_id:old.id})).replaced_by,revision.id);
  });
  await t.test('browse is newest first with a hard cap and narrow excerpts',async()=>{
    await db.exec("insert into ideas(text,created_at) select repeat('seed ',60),now()-i*interval '1 day' from generate_series(1,52) i");
    const many=await search('*',{p_limit:500});
    assert.equal(many.length,50);
    assert.ok(many.every((r,i)=>r.text.length<=180 && (!i || Date.parse(many[i-1].updated_at)>=Date.parse(r.updated_at))));
    assert.equal((await search('seed',{p_limit:500})).length,12);
  });
});
