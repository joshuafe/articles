import assert from 'node:assert/strict';
import test from 'node:test';
import {setup} from './db.mjs';

test('memory and the existing ledger share one PostgreSQL index surface',async t=>{
  const {db,author,other,voice,reader,legacy,project,rpc,one}=await setup();
  t.after(()=>db.close());
  const note = {p_token:author.id,p_text:'The parcel has cedar trees',p_title:'Survey findings',
    p_kind:'handoff',p_evidence:'source_excerpt',p_project:'Orchard',p_locator:'Survey p. 5'};
  const save=delta=>rpc('fpm_remember',{...note,...delta});
  const search=(q,extra={})=>rpc('fpm_search',{p_query:q,...extra});
  const read=(id,offset=0)=>rpc('fpm_fetch',{p_id:id,p_offset:offset});
  await t.test('Indexes all five existing families, even inherited project links',async()=>{
    for(const [q,kind] of Object.entries({robin:'project',inspection:'target',slope:'task',sunlight:'decision',wildflowers:'idea'})){
      const [row]=await search(q,{p_project:project});
      assert.equal(row.kind,kind);assert.equal(row.project,'Orchard');
      assert.equal((await read(row.id)).id,row.id);
    }
    await db.exec("update tasks set text='Measure distance'");
    assert.equal((await search('slope')).length,0);
    assert.equal((await search('distance')).length,1);
  });
  const a=await save({});
  await t.test('One receipt and audit entry, no planner task or status mutation',async()=>{
    const b=await save({});
    assert.equal(b.id,a.id);assert.ok(b.duplicate);assert.ok(!a.duplicate);
    assert.equal((await one("select count(*) as n from events where entity='memory'")).n,1);
    assert.equal((await one("select count(*) as n from tasks")).n,1);
    assert.equal((await read(a.id)).locator,note.p_locator);
    assert.equal((await search('cedar'))[0].source,'claude');
    assert.equal((await search('cedar',{p_kind:'document'})).length,0);
    assert.equal((await search('cedar',{p_project:'orchard'}))[0].id,a.id);
    await assert.rejects(search('cedar',{p_project:'or'}),/exact project/);
    await assert.rejects(search('!!!!!'),/keywords/);
  });
  await t.test('Read, legacy and revoked writers denied at SQL layer',async()=>{
    for(const token of [reader,legacy])await assert.rejects(save({p_token:token.id}));
    await db.query("update api_tokens set revoked_at=now() where id=$1",[other.id]);
    await assert.rejects(save({p_token:other.id}));
    await db.query("update api_tokens set revoked_at=null where id=$1",[other.id]);
  });
  await t.test('Revisions retain provenance, reject cross-writer and stale updates',async()=>{
    const revision={p_supersedes:a.id.split(':')[1],p_text:'The parcel has hazelnut trees',p_key:'check-1'};
    await assert.rejects(save({...revision,p_token:other.id}),/original writer/);
    const b=await save(revision);
    assert.equal((await save(revision)).id,b.id);
    await assert.rejects(save({...revision,p_text:'wrong'}),/different record/);
    await assert.rejects(save({...revision,p_key:'check-2'}),/original writer/);
    assert.equal((await search('cedar')).length,0);
    assert.equal((await read(a.id)).replaced_by,b.id);
    assert.equal((await read(b.id)).supersedes,a.id);
    assert.equal((await search('hazelnut'))[0].id,b.id);
  });
  await t.test('Long text is paged, isolated and searchable, including late matches',async()=>{
    const content='tree '.repeat(1500)+'Apricot';
    const b=await save({p_project:null,p_kind:'document',p_text:content});
    const part=await read(b.id);
    assert.equal(part.next_offset,4000);
    assert.equal(part.text+(await read(b.id,4000)).text,content);
    assert.equal((await search('apricot'))[0].id,b.id);
    assert.equal((await search('apricot',{p_project:'Orchard'})).length,0);
    assert.equal((await read(b.id,9000)),null);
  });
  await t.test('Exact inbox retry creates a single open task and audit event',async()=>{
    const args={p_token:voice.id,p_text:'Measure leaf area',p_project:'Orchard'};
    const a=await rpc('fpm_capture',args),b=await rpc('fpm_capture',args);
    assert.ok(!a.duplicate);assert.ok(b.duplicate);assert.equal(b.taskId,a.taskId);
    assert.equal((await search('leaf area'))[0].id,'task:'+a.taskId);
    assert.equal((await one("select count(*) as n from events where entity='task'")).n,1);
    await assert.rejects(rpc('fpm_capture',{...args,p_token:reader.id}));
  });
  await t.test('No client SQL permissions',async()=>{
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(search('parcel'),/permission denied/);
      await assert.rejects(one('select * from fpm_records'),/permission denied/);
      await assert.rejects(one('select * from memories'),/permission denied/);
      await assert.rejects(save({}),/permission denied/);
    }
    await db.exec('reset role');
  });
});

test('hardened planner update triggers still refresh versions and timestamps', async t=>{
  const {db,one,project}=await setup();
  t.after(()=>db.close());
  const before=await one("select id,version from tasks limit 1");
  const updated=await one("update tasks set text='Collect samples' where id=$1 returning version",[before.id]);
  assert.equal(updated.version,before.version+1);
  const row=await one("update projects set goal='Compare sites',updated_at='2000-01-01' where id=$1 returning updated_at>'2000-01-01' as stamped",[project]);
  assert.ok(row.stamped);
});

test('dashboard operator can resume and search only with preexisting read access', async t=>{
  const {db,rpc}=await setup();
  t.after(()=>db.close());
  const {readFile}=await import('node:fs/promises');
  const sql=await readFile(new URL('../supabase/migrations/20261228200950_dashboard_lookup.sql', import.meta.url),'utf8');
  await db.exec('reset role; create role supabase_read_only_user bypassrls');
  await db.exec(sql);
  await db.exec('set role supabase_read_only_user');
  await assert.rejects(rpc('fpm_resume',{p_project:'Orchard'}),/permission denied/);
  await db.exec('reset role; grant pg_read_all_data to supabase_read_only_user');
  await db.exec(sql);
  await db.exec('set role supabase_read_only_user');
  assert.equal((await rpc('fpm_resume',{p_project:'Orchard'})).project.name,'Orchard');
  assert.equal((await rpc('fpm_search',{p_query:'slope'}))[0].kind,'task');
  await assert.rejects(db.query("select public.fpm_capture(null,'test')"),/permission denied/);
  await assert.rejects(db.query("select * from fpm_admin.connect_client('claude','read','Test')"),/permission denied/);
});
