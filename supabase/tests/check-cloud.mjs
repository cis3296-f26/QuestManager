// Isolated PostgreSQL only: synthetic accounts never touch the hosted project.
import fs from 'node:fs';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to public;grant execute on function auth.uid() to public;
insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');`);
const sql=fs.readFileSync(new URL('../migrations/20261209180515_adventure_cloud_saves.sql',import.meta.url),'utf8');await db.exec(sql);
const A='00000000-0000-0000-0000-000000000001',B='00000000-0000-0000-0000-000000000002';
async function sync(who,levels,expected=who){await db.exec(`reset role;select set_config('request.jwt.claim.sub','${who}',false);set role authenticated;`);return(await db.query('select public.qm_adventure_sync($1,$2) as saved',[expected,{version:1,levels}])).rows[0].saved;}
const rec=(coinIds,bestTimeMs,coinRevision=0)=>({completed:true,coinIds,bestTimeMs,coinRevision});
await sync(A,{1:rec(['level-1-coin-1','invented'],9000)});
let x=await sync(A,{1:rec(['level-1-coin-2'],6000),2:rec([],8000)});
assert.deepEqual(x.levels[1].coinIds,['level-1-coin-1','level-1-coin-2']);assert.equal(x.levels[1].bestTimeMs,6000);assert.equal(x.levels[2].completed,true);
x=await sync(A,{});assert.equal(x.levels[1].bestTimeMs,6000);
assert.deepEqual((await sync(B,{})).levels,{});
await assert.rejects(sync(B,{},A),/Account changed/);
await assert.rejects(db.query('select * from qm_adventure.saves'),/permission denied/);
await db.exec('reset role;set role anon');await assert.rejects(db.query('select public.qm_adventure_sync($1,$2)',[A,{version:1,levels:{}}]),/permission denied/);
await sync(A,{1:rec([],7000,1)});x=await sync(A,{1:rec(['level-1-coin-3'],5000)});assert.deepEqual(x.levels[1].coinIds,[]);assert.equal(x.levels[1].bestTimeMs,5000);
x=await sync(A,{1:rec(['level-1-coin-3'],8000,1)});assert.deepEqual(x.levels[1].coinIds,['level-1-coin-3']);assert.equal(x.levels[1].bestTimeMs,5000);
x=await sync(A,{3:rec(['level-3-coin-1'],0),4:rec([],1.2),11:rec([],9000)});assert.equal(x.levels[3].bestTimeMs,undefined);assert.equal(x.levels[4].bestTimeMs,undefined);assert.equal(x.levels[11],undefined);
await db.exec('reset role');const r=await db.query("select relrowsecurity from pg_class where oid='qm_adventure.saves'::regclass");assert.equal(r.rows[0].relrowsecurity,true);
console.log('PASS: isolated PostgreSQL migration, merges, repeat import, account isolation, anonymous rejection, direct-table denial, reset precedence, time/coin validation, RLS');await db.close();
