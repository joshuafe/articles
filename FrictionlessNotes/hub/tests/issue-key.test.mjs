import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setup} from './db.mjs';

const script = await readFile(new URL('../scripts/issue-memory-key.sql', import.meta.url), 'utf8');
const placeholder = "'CHOOSE_PROFILE', 'read', 'CHOOSE_DEVICE'";

test('issue-memory-key.sql creates only fresh scoped credentials', async t => {
  const {db, one, legacy} = await setup();
  t.after(() => db.close());
  await db.exec('reset role');
  const issue = async (profile, scope, label) => {
    const sql = script.replace(placeholder, `'${profile}', '${scope}', '${label}'`);
    return (await db.exec(sql)).at(-1).rows[0];
  };
  const inspect = key => one(`select id,source,trusted,kind,memory_access,revoked_at
    from public.authenticate_token($1)`, [key]);
  const before = await inspect(legacy.key);
  const count = async () => (await one('select count(*) as n from public.api_tokens')).n;
  const n = await count();

  await t.test('rejects untouched template, unsupported sources and privilege mistakes', async () => {
    await assert.rejects(db.exec(script), /client profile/);
    for (const [profile, scope, label] of [
      ['mac','read','Work'], ['feed','read','Home'], ['claude','legacy','Home'],
      ['siri','contribute','Phone'], ['copilot','voice','Test'], ['gemini','admin','Work'],
      ['claude','read','CHOOSE_DEVICE'], ['chatgpt','read',''], ['codex','read',' Mac'],
    ]) await assert.rejects(issue(profile, scope, label), /Choose/);
    assert.equal(await count(), n);
  });

  const first = await issue('codex','read','MacBook');
  await t.test('returns the credential once, persists only the hash, never changes legacy rights', async () => {
    assert.match(first.bearer_once, /^fpm_codex_[0-9a-f]{48}$/);
    assert.equal(first.profile, 'codex');
    assert.equal(first.access_level, 'read');
    assert.deepEqual(await inspect(first.bearer_once), {
      id: first.credential_id, source:'codex', trusted:false, kind:'assistant', memory_access:'read', revoked_at:null,
    });
    const row = await one('select * from public.api_tokens where id=$1', [first.credential_id]);
    assert.ok(!JSON.stringify(row).includes(first.bearer_once));
    assert.deepEqual(await inspect(legacy.key), before);
  });

  await t.test('rejects accidental duplicate, rotates by ID, and permits distinct authorized profiles', async () => {
    await assert.rejects(issue('codex','contribute','macbook'), /key .* active/);
    assert.equal(await count(), n + 1);
    await db.query('update public.api_tokens set revoked_at=now() where id=$1', [first.credential_id]);
    assert.equal((await inspect(first.bearer_once)).id, null);
    const second = await issue('codex','contribute','MacBook');
    assert.notEqual(first.credential_id,second.credential_id);
    assert.notEqual(first.bearer_once,second.bearer_once);
    assert.equal((await inspect(second.bearer_once)).memory_access,'contribute');
    for (const [source, permission] of [
      ['claude','contribute'],['antigravity','read'],['gemini','read'],['copilot','read'],
      ['chatgpt','read'],['siri','voice'],['siri','read'],
    ]) {
      const created = await issue(source,permission,'test-' + permission);
      assert.equal((await inspect(created.bearer_once)).memory_access,permission);
    }
  });

  await t.test('the session helper grants no extra privileges', async () => {
    for (const role of ['anon','authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(one("select * from pg_temp.fpm_issue_memory_key('claude','read','Tablet')"), /permission denied/);
      await db.exec('reset role');
    }
  });
});

test('owner connects one client without exposing key issuance to API roles', async t=>{
  const {db,one}=await setup();
  t.after(()=>db.close());
  const command="select * from fpm_admin.connect_client('claude','read','Personal')";
  for(const role of ['service_role','anon','authenticated']){
    await db.exec('reset role; set role '+role);
    await assert.rejects(one(command),/permission denied/);
  }
  await db.exec('reset role');
  const row=await one(command);
  assert.equal(row.access_level,'read');
  assert.equal(row.profile,'claude');
  assert.ok(row.bearer_once.startsWith('fpm_claude_'));
  await assert.rejects(one(command),/active/);
  await assert.rejects(one("select * from fpm_admin.connect_client('siri','contribute','iPhone')"), /Choose/);
});
