import {setup} from './db.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

test('project wall query returns only the current register and open records, and writes nothing',async t=>{
  const {db,one,author,rpc}=await setup();
  t.after(()=>db.close());
  const sql=await readFile(new URL('../scripts/project-wall.sql',import.meta.url),'utf8');
  await db.exec('reset role');
  const save=(kind,title,body)=>rpc('fpm_remember',{p_token:author.id,p_text:body,p_title:title,p_kind:kind,p_evidence:'assistant_summary'});
  const empty=(await one(sql)).wall;
  assert.equal(empty.register,null);
  assert.deepEqual(empty.open_tasks,[]);
  assert.deepEqual(empty.papers,[]);
  await save('document','Project register','old line');
  const old=(await one("select id from memories where title='Project register'")).id;
  await db.query(`insert into memories(kind,title,body,evidence,source,token_id,supersedes)
    values ('document','Project register','new line','assistant_summary','claude',$1,$2)`,[author.id,old]);
  await save('document','Work list about the project register','not the wall');
  await save('document','Paper: Example 2030, pears','summary');
  await save('note','Idea: Plant pears','why');
  await db.exec("insert into tasks(text,done) values ('Buy stakes',false),('Dig holes',true)");
  const count=()=>one('select (select count(*) from memories) m,(select count(*) from tasks) t,(select count(*) from events) e');
  const before=await count();
  await db.exec('begin read only');
  const wall=(await one(sql)).wall;
  await db.exec('commit');
  assert.deepEqual(await count(),before);
  assert.equal(wall.register,'new line');
  assert.deepEqual(wall.open_tasks.map(x=>x.text),['Buy stakes']);
  assert.deepEqual(wall.deadlines.map(x=>x.title),['Site inspection']);
  assert.deepEqual(wall.papers.map(x=>x.title),['Paper: Example 2030, pears']);
  assert.deepEqual([...wall.ideas].sort(),['Consider wildflowers','Idea: Plant pears']);
});
