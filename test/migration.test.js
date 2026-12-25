import { DatabaseSync } from 'node:sqlite';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { moveToBin, restore, binDetail } from '../src/bin.js';
import { readFile, mkdtemp, rm, cp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { invite, redeem, decideRegistration, cleanupInvitations } from '../src/registration.js';
import { openStore } from '../src/db.js';
import { authenticate, hashToken } from '../src/auth.js';

async function seedV11(root) {
    const db = new DatabaseSync(join(root,'coordinator.sqlite'));
    try {
      db.exec(await readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
      const migrations=new URL('../src/migrations/',import.meta.url);
      for (const name of (await readdir(migrations)).sort()) {
        if (/^0(0[2-9]|1[01])-.*[.]sql$/.test(name)) db.exec(await readFile(new URL(name,migrations),'utf8'));
      }
      assert.equal(db.prepare('PRAGMA user_version').get().user_version,11);
      db.exec(`INSERT INTO projects VALUES ('p','Chat','D:/Chat');
        INSERT INTO project_records VALUES ('p','REC-1','requirement',2,NULL,'draft');
        INSERT INTO project_record_versions VALUES ('p','REC-1',1,'First','Body','[]','owner',1),
          ('p','REC-1',2,'Second','Body','[]','owner',2);`);
    } finally { db.close(); }
}

test('v11 to v12 keeps existing records active with their original revisions',async()=>{
  const root = await mkdtemp(join(tmpdir(),'coordinator-bin-'));
  try {
    await seedV11(root);
    const current=openStore(root);
    try {
      assert.equal(current.prepare('PRAGMA user_version').get().user_version,12);
      assert.equal(current.prepare('SELECT revision FROM active_records').get().revision,2);
      assert.equal(current.prepare('SELECT count(*) AS n FROM project_record_versions').get().n,2);
      assert.equal(current.prepare('SELECT * FROM object_deletions').get(),undefined);
      assert.equal(current.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    } finally { current.close(); }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('stopped v11 backup, failed migration rollback, isolated recovery, Bin and v12 restart',async()=>{
  const root=await mkdtemp(join(tmpdir(),'coordinator recovery '));
  const file=join(root,'coordinator.sqlite');
  async function backup(dir,version) {
    const source=join(dir,'coordinator.sqlite');
    if (process.platform==='win32') {
      const shell=spawnSync('pwsh.exe',['-Version'],{windowsHide:true}).status===0?'pwsh.exe':'powershell.exe';
      execFileSync(shell,['-NoProfile','-NonInteractive','-File',
        fileURLToPath(new URL('../scripts/backupDB.ps1',import.meta.url)),'-ExpectedVersion',String(version)],
        {env:{...process.env,PROJECT_COORDINATOR_DATA_DIR:dir},windowsHide:true,encoding:'utf8'});
    } else await cp(source,join(dir,'coordinator_backup_v'+version+'_test.sqlite'));
    const copies=(await readdir(dir)).filter(name=>name.startsWith('coordinator_backup_v'+version+'_'));
    assert.equal(copies.length,1);
    const copy=join(dir,copies[0]);
    assert.deepEqual(await readFile(copy),await readFile(source));
    return copy;
  }
  try {
    await seedV11(root);
    const seed=new DatabaseSync(file);
    try {
      for(let i=2;i<=12;i++){
        seed.prepare("INSERT INTO project_records VALUES ('p',?,'requirement',1,NULL,'draft')").run('REC-'+i);
        seed.prepare("INSERT INTO project_record_versions VALUES ('p',?,1,?,'Body','[]','owner',1)").run('REC-'+i,'Requirement '+i);
      }
    } finally { seed.close(); }
    const original=await backup(root,11);
    // Trigger a failure late in migration 012, after its tables and indexes are created.
    const fault=new DatabaseSync(file);
    try { fault.exec('CREATE VIEW active_records AS SELECT 1'); } finally { fault.close(); }
    assert.throws(()=>openStore(root),/active_records/);
    const failed=new DatabaseSync(file,{readOnly:true});
    try {
      assert.equal(failed.prepare('PRAGMA user_version').get().user_version,11);
      assert.equal(failed.prepare("SELECT 1 FROM sqlite_master WHERE name='object_deletions'").get(),undefined);
    } finally { failed.close(); }
    const recovered=join(root,'recovered');
    const restoredFile=join(recovered,'coordinator.sqlite');
    await cp(original,restoredFile,{force:false,errorOnExist:true});
    assert.deepEqual(await readFile(restoredFile),await readFile(original));
    const actor={id:'owner',owner:true};
    const count=db=>db.prepare('SELECT count(*) AS n FROM active_records').get().n;
    const upgraded=openStore(recovered);
    let entry;
    try {
      assert.equal(count(upgraded),12);
      const [status,row]=moveToBin(upgraded,actor,'p',{objectType:'requirement',objectId:'REC-1',expectedRevision:2,reason:'Rehearsal'},'rehearsal');
      assert.equal(status,201);
      entry=row.id;
      assert.equal(count(upgraded),11);
    } finally { upgraded.close(); }
    const archived=await backup(recovered,12);
    const retry=join(root,'retry');
    await cp(archived,join(retry,'coordinator.sqlite'));
    const reopened=openStore(retry);
    try {
      assert.equal(count(reopened),11);
      assert.equal(binDetail(reopened,entry,new URLSearchParams()).history.items.length,2);
      assert.equal(restore(reopened,actor,entry)[0],200);
      assert.equal(count(reopened),12);
      assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.equal(reopened.prepare('PRAGMA foreign_key_check').get(),undefined);
    } finally { reopened.close(); }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('v1 migration retains identities, assignments and read receipts', async () => {
  const path = await mkdtemp(join(tmpdir(), 'coordinator-migration-'));
  const legacyToken = 'a'.repeat(43);
  try {
    const old = new DatabaseSync(join(path, 'coordinator.sqlite'));
    try {
      old.exec(await readFile(new URL('../src/schema.sql', import.meta.url), 'utf8'));
      old.prepare('INSERT INTO ais VALUES (?,?,?,?,?)').run('a', 'AI', null, hashToken(legacyToken), 0);
      old.exec(`
        INSERT INTO projects VALUES ('p','Project','D:/Project');
        INSERT INTO roles VALUES ('r','Reviewer','reviewer','Review','Details');
        INSERT INTO assignments VALUES ('p','a','r');
        INSERT INTO messages VALUES (1,'p','owner',NULL,NULL,'Summary','[]','key','payload');
        INSERT INTO receipts VALUES ('a',1);
      `);
    } finally { old.close(); }
    const migrated = openStore(path);
    try {
      assert.equal(migrated.prepare('PRAGMA user_version').get().user_version, 12);
      assert.equal(migrated.prepare('SELECT createdAt FROM messages').get().createdAt, null);
      assert.equal(migrated.prepare('SELECT recipientId FROM messages').get().recipientId, null);
      assert.equal(migrated.prepare('SELECT userId FROM memberships WHERE projectId=?').get('p').userId, 'a');
      assert.equal(migrated.prepare('SELECT roleId FROM assignments').get().roleId, 'r');
      assert.equal(authenticate(migrated, 'Bearer ' + legacyToken, 'b'.repeat(43)).id, 'a');
      assert.equal(migrated.prepare('SELECT summary FROM messages').get().summary, 'Summary');
      assert.equal(migrated.prepare('SELECT messageId FROM receipts').get().messageId, 1);
    } finally { migrated.close(); }
  } finally { await rm(path, { recursive: true, force: true }); }
});

test('v9 rollout preserves evidence and restores a stopped-store backup after a failed upgrade', async () => {
  const root = await mkdtemp(join(tmpdir(),'coordinator-rollout-'));
  const stage = await mkdtemp(join(root,'stage-'));
  const backup = join(root,'backup');
  const restored = join(root,'restored');
  const file = directory => join(directory,'coordinator.sqlite');
  try {
    const db = new DatabaseSync(file(stage));
    try {
      db.exec('PRAGMA foreign_keys=ON');
      db.exec(await readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
      const migrations = new URL('../src/migrations/',import.meta.url);
      for (const name of (await readdir(migrations)).sort()) {
        if (/^00[2-9]-.*[.]sql$/.test(name)) db.exec(await readFile(new URL(name,migrations),'utf8'));
      }
      assert.equal(db.prepare('PRAGMA user_version').get().user_version,9);
      db.exec(`
        INSERT INTO projects VALUES ('p','Sample','D:/Sample');
        INSERT INTO work_items VALUES ('p','FEAT-1',1,'feature','Chat','Two seats',NULL,'owner','in_review',NULL,4);
        INSERT INTO test_cases VALUES ('p','case','FEAT-1',1);
        INSERT INTO test_case_versions VALUES ('p','case',1,'Capacity','Check seats',1,'[]','owner',1);
        INSERT INTO test_steps VALUES ('p','case',1,1,'Join','Room full','Rejected');
        INSERT INTO test_runs VALUES ('p','run','Test','sample','v9','owner',1,3,1);
        INSERT INTO case_executions VALUES ('p','run','attempt','case',1,4,1,'owner',3,2,'pass');
        INSERT INTO step_results VALUES ('p','run','attempt',1,'Rejected','pass','["proof.txt"]','owner');
      `);
    } finally { db.close(); }
    await cp(stage,backup,{recursive:true});
    // Simulate an index-name collision late in migration 010 on the disposable working copy.
    const broken = new DatabaseSync(file(stage));
    try { broken.exec('CREATE INDEX execution_completion ON work_items(id)'); }
    finally { broken.close(); }
    assert.throws(()=>openStore(stage),/already exists/);
    const failed = new DatabaseSync(file(stage),{readOnly:true});
    try {
      assert.equal(failed.prepare('PRAGMA user_version').get().user_version,9);
      assert.ok(!failed.prepare('PRAGMA table_info(work_items)').all().some(c=>c.name==='workRevision'));
    } finally { failed.close(); }
    await cp(backup,restored,{recursive:true});
    assert.deepEqual(await readFile(file(restored)),await readFile(file(backup)));
    for (let i=0;i<2;i++) {
      const current = openStore(restored);
      try {
        assert.equal(current.prepare('PRAGMA user_version').get().user_version,12);
        assert.equal(current.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        assert.deepEqual(current.prepare('PRAGMA foreign_key_check').all(),[]);
        assert.equal(current.prepare('SELECT workRevision FROM work_items').get().workRevision,4);
        assert.equal(current.prepare('SELECT evidenceRequired FROM test_steps').get().evidenceRequired,0);
        assert.equal(current.prepare('SELECT evidence FROM step_results').get().evidence,'["proof.txt"]');
        assert.equal(current.prepare('SELECT verdict FROM case_executions WHERE workRevision=4').get().verdict,'pass');
      } finally { current.close(); }
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('v10 identities, history, roles and credentials upgrade to v12',async()=>{
  const root = await mkdtemp(join(tmpdir(),'coordinator-users-'));
  try {
    const db = new DatabaseSync(join(root,'coordinator.sqlite'));
    const migrations = new URL('../src/migrations/',import.meta.url);
    try {
      db.exec('PRAGMA foreign_keys=ON');
      db.exec(await readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
      for (const name of (await readdir(migrations)).sort()) {
        if (/^0(0[2-9]|10)-.*[.]sql$/.test(name)) db.exec(await readFile(new URL(name,migrations),'utf8'));
      }
      db.exec(`
        INSERT INTO projects VALUES ('p','Chat','D:/Chat');
        INSERT INTO roles VALUES ('r','Dev','dev','Dev','Dev');
        INSERT INTO ais VALUES ('a','Same',NULL,'legacy1',0),('b','Same','Demo','legacy2',1);
        INSERT INTO assignments VALUES ('p','a','r');
        INSERT INTO memberships VALUES ('p','a');
        INSERT INTO invitations VALUES ('secret',100,1),('pending',100,1);
        INSERT INTO registration_requests VALUES (1,'r1','secret','Same',NULL,'claimed',100,'a'),
          (2,'r2','pending','Other',NULL,'approved',100,NULL);
        INSERT INTO messages(projectId,author,summary,evidenceRefs,sendKey,payload) VALUES ('p','a','hello','[]','key','payload');
        INSERT INTO receipts VALUES ('a',1);
        INSERT INTO work_items VALUES ('p','FEAT-1',1,'feature','Chat','Test',NULL,'a','ready',NULL,1,1);
      `);
      for (const id of ['a','b']) db.prepare('INSERT INTO ai_credentials VALUES (?,?,?,?,1,NULL)').run(id,id,'original',hashToken(id.repeat(43)));
    } finally { db.close(); }
    const current = openStore(root);
    try {
      assert.equal(current.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
      assert.deepEqual(current.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(current.prepare('SELECT COUNT(DISTINCT username) n FROM users').get().n,2);
      assert.equal(current.prepare('SELECT COUNT(*) n FROM invitations').get().n,0);
      assert.equal(current.prepare('SELECT userId FROM registration_requests WHERE sequence=1').get().userId,'a');
      assert.equal(current.prepare('SELECT status FROM registration_requests WHERE sequence=2').get().status,'expired');
      assert.equal(current.prepare('SELECT roleId FROM assignments JOIN memberships USING(projectId,userId)').get().roleId,'r');
      assert.equal(current.prepare('SELECT assigneeId FROM work_items').get().assigneeId,'a');
      assert.equal(current.prepare('SELECT userId FROM receipts').get().userId,'a');
      const actor=authenticate(current,'Bearer '+'a'.repeat(43),'z'.repeat(43));
      assert.equal(actor.displayName,'Same');
      assert.equal(actor.user_type,'ai');
      assert.throws(()=>authenticate(current,'Bearer '+'b'.repeat(43),'z'.repeat(43)),/Invalid credentials/);
    } finally {current.close();}
  } finally {await rm(root,{recursive:true,force:true});}
});

test('each invitation deadline blocks claims and cleanup retains decision history',async t=>{
  const root = await mkdtemp(join(tmpdir(),'coordinator-expiry-'));
  const db = openStore(root);
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  try {
    const day=86400000;
    for (const stage of ['new','pending','approved']) {
      const invitation=invite(db,'http://127.0.0.1',{user_type:'ai'});
      const secret=invitation.url.split('/').at(-1);
      const body={username:stage,displayName:stage};
      if (stage!=='new') {
        const [,request]=redeem(db,secret,body);
        if (stage==='approved') {
          now+=day-1;
          decideRegistration(db,request.requestId,{decision:'approved'});
        }
      }
      now+=stage==='new'?900000:day;
      assert.throws(()=>redeem(db,secret,{}),error=>error.status===410);
      cleanupInvitations(db);
      assert.equal(db.prepare('SELECT count(*) n FROM invitations').get().n,0);
    }
    assert.equal(db.prepare("SELECT count(*) n FROM registration_requests WHERE status='expired'").get().n,2);
    assert.equal(db.prepare('SELECT count(*) n FROM users').get().n,0);
  } finally {
    db.close();
    await rm(root,{recursive:true,force:true});
  }
});
