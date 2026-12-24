import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createIsolatedPool} from './isolated-pool.js';
import {createSystemOutbox, enqueueSystemEvent} from '../src/modules/mastodon-system/outbox.js';
test('existing outbox isolated migration, atomic rollback, dedupe and concurrent claims', {skip: !process.env.ISOLATED_PG_CONFIG}, async () => {
    const raw = createIsolatedPool(), schema = 'system_post_' + randomUUID().replaceAll('-', ''), rewrite = q => q.replaceAll('public.', schema + '.');
    const pool = {query: (q, p) => raw.query(rewrite(q), p), async connect() {const c = await raw.connect(); return {release: () => c.release(), query: (q, p) => c.query(rewrite(q), p)};} };
    await raw.query(`create schema ${schema}`);
    try {
        await raw.query(`create table ${schema}.mastodon_event(like public.mastodon_event including all);create table ${schema}.system_config(like public.system_config including all)`);
        await pool.query('alter table public.mastodon_event drop column post_payload');
        await pool.query(fs.readFileSync(new URL('../../supabase/migrations/20261211091803_gacha_post_payload.sql', import.meta.url), 'utf8'));
        await pool.query("insert into public.system_config(config_key,config_value) values('operating_announcements',$1)", [JSON.stringify({events: {death: {enabled: true, visibility: 'unlisted', template: '{character} 사망', retryEnabled: true, maxAttempts: 3, retryMinutes: 5}}})]);
        const event = {type: 'death', key: '1:1', values: {character: '테스트'}};
        const c = await pool.connect(); await c.query('begin'); await enqueueSystemEvent(c, event); await c.query('rollback'); c.release();
        assert.equal((await pool.query('select * from public.mastodon_event')).rowCount, 0);
        await enqueueSystemEvent(pool, event); await enqueueSystemEvent(pool, event);
        assert.equal((await pool.query('select * from public.mastodon_event')).rowCount, 1);
        const outbox = createSystemOutbox(pool);
        await pool.query("update public.system_config set config_value=jsonb_set(config_value,'{events,death,enabled}','false') where config_key='operating_announcements'");assert.equal(await outbox.claim(),null);
        await pool.query("update public.system_config set config_value=jsonb_set(config_value,'{events,death,enabled}','true') where config_key='operating_announcements'");
        const claims = await Promise.all([outbox.claim(), outbox.claim()]); assert.equal(claims.filter(Boolean).length, 1);
        await outbox.finish(claims.find(Boolean), {remoteId: '789'}); assert.equal((await pool.query('select status from public.mastodon_event')).rows[0].status, 'SENT');
        await enqueueSystemEvent(pool, {...event, key: '1:2'});
        await pool.query("update public.mastodon_event set attempt_at=clock_timestamp()-interval '10 seconds'");
        const claimed = await outbox.claim(); await outbox.finish(claimed, {error: 'RATE_LIMITED', retry: true, delay: 300}); assert.equal(await outbox.claim(), null);
        await pool.query("update public.mastodon_event set next_attempt_at=clock_timestamp()-interval '1 second',attempt_at=clock_timestamp()-interval '10 seconds' where status='FAILED'");
        const retried = await outbox.claim(); assert.ok(retried);
        await pool.query("update public.mastodon_event set lease_until=clock_timestamp()-interval '1 second',attempt_at=clock_timestamp()-interval '10 seconds' where lease_token is not null");
        assert.equal(await outbox.claim(), null); assert.equal((await pool.query("select last_error from public.mastodon_event where status='FAILED'")).rows[0].last_error, 'DELIVERY_UNCERTAIN');
    } finally {await raw.query(`drop schema ${schema} cascade`); await raw.end();}
});


test('feed signal commits only sent transitions, preserves game data and rejects public writes', {skip:!process.env.ISOLATED_PG_CONFIG}, async()=>{
 const raw=createIsolatedPool(),schema='feed_signal_'+randomUUID().replaceAll('-',''),rewrite=q=>q.replaceAll('public.',schema+'.');
 const query=(q,p)=>raw.query(rewrite(q),p);
 try{
  await raw.query('create schema '+schema);
  await raw.query('create table '+schema+'.mastodon_event(like public.mastodon_event including all); create table '+schema+'.system_config(like public.system_config including all)');
  await query(fs.readFileSync(new URL('../../supabase/migrations/20261116021026_system_feed_realtime_signal.sql',import.meta.url),'utf8'));
  const revision=async()=>(await query('select revision from public.system_feed_signal')).rows[0].revision;
  const initial=await revision();
  const event=(await query("insert into public.mastodon_event(event_type,message,status,dedupe_key) values('dice','fixture','PENDING','feed-signal-fixture') returning id")).rows[0];
  assert.equal(await revision(),initial);
  await query("update public.mastodon_event set status='FAILED' where id=$1",[event.id]);assert.equal(await revision(),initial);
  const c=await raw.connect();
  try{await c.query('begin');await c.query(rewrite("update public.mastodon_event set status='SENT',remote_status_id='123' where id=$1"),[event.id]);await c.query('rollback');}finally{c.release();}
  assert.equal(await revision(),initial);
  await query("update public.mastodon_event set status='SENT',remote_status_id='123' where id=$1",[event.id]);const sent=await revision();assert.notEqual(sent,initial);
  await query("update public.mastodon_event set status='SENT' where id=$1",[event.id]);assert.equal(await revision(),sent);
  await query("insert into public.system_config(config_key,config_value) values('operating_homepage','{}')");
  await query("update public.system_config set config_value=jsonb_build_object('enabled',true) where config_key='operating_homepage'");assert.notEqual(await revision(),sent);
  const privileges=(await raw.query("select has_table_privilege('anon',$1,'SELECT') as read,has_table_privilege('anon',$1,'UPDATE') as write,has_table_privilege('authenticated',$1,'UPDATE') as runner_write",[schema+'.system_feed_signal'])).rows[0];assert.deepEqual(privileges,{read:true,write:false,runner_write:false});
  await raw.query('grant usage on schema '+schema+' to anon');
  const reader=await raw.connect();try{await reader.query('begin');await reader.query('set local role anon');const result=await reader.query('select * from '+schema+'.system_feed_signal');assert.deepEqual(Object.keys(result.rows[0]).sort(),['revision','singleton']);await assert.rejects(reader.query('update '+schema+'.system_feed_signal set revision=gen_random_uuid()'),{code:'42501'});await reader.query('rollback');}finally{reader.release();}
  assert.equal((await query('select count(*)::integer as n from public.mastodon_event')).rows[0].n,1);
 }finally{await raw.query('drop schema if exists '+schema+' cascade');await raw.end();}
});


test('immediate dice claim selects only its event and shares the Cron throttle and lease', {skip:!process.env.ISOLATED_PG_CONFIG}, async()=>{
 const raw=createIsolatedPool(),schema='dice_delivery_'+randomUUID().replaceAll('-',''),rewrite=q=>q.replaceAll('public.',schema+'.');
 const pool={query:(q,p)=>raw.query(rewrite(q),p),async connect(){const c=await raw.connect();return {query:(q,p)=>c.query(rewrite(q),p),release:()=>c.release()};}};
 try{
  await raw.query('create schema '+schema);await raw.query('create table '+schema+'.mastodon_event(like public.mastodon_event including all);create table '+schema+'.system_config(like public.system_config including all)');
  const policy={enabled:true,visibility:'private',retryEnabled:false};await pool.query("insert into public.system_config(config_key,config_value) values('operating_announcements',$1)",[JSON.stringify({events:{death:policy,dice:policy}})]);
  await enqueueSystemEvent(pool,{type:'death',key:'older',values:{character:'fixture'}});await enqueueSystemEvent(pool,{type:'dice',key:'current',values:{character:'fixture',result:'42'}});
  const key=(await pool.query("select dedupe_key from public.mastodon_event where event_type='dice'")).rows[0].dedupe_key;
  const targeted=createSystemOutbox(pool,{dedupeKey:key}),general=createSystemOutbox(pool);
  const row=await targeted.claim();assert.equal(row.event_type,'dice');assert.equal(await general.claim(),null);assert.equal(await targeted.claim(),null);
  await targeted.finish(row,{remoteId:'987'});await pool.query("update public.mastodon_event set attempt_at=clock_timestamp()-interval '10 seconds'");assert.equal(await targeted.claim(),null);assert.equal((await general.claim()).event_type,'death');
 }finally{await raw.query('drop schema if exists '+schema+' cascade');await raw.end();}
});


test('gacha split preparation is atomic, stable on retry and claims each part once', {skip: !process.env.ISOLATED_PG_CONFIG}, async () => {
    const raw = createIsolatedPool(), schema = 'gacha_parts_' + randomUUID().replaceAll('-', '');
    const rewrite = sql => sql.replaceAll('public.', schema + '.');
    const pool = {query: (sql, params) => raw.query(rewrite(sql), params), async connect() {
        const c = await raw.connect(); return {query: (sql, params) => c.query(rewrite(sql), params), release: () => c.release()};
    }};
    await raw.query('create schema ' + schema);
    try {
        for (const table of ['mastodon_event', 'system_config']) await raw.query('create table ' + schema + '.' + table + ' (like public.' + table + ' including all)');
        await pool.query("insert into public.system_config(config_key,config_value) values('operating_announcements',$1)", [JSON.stringify({events: {gacha: {enabled: true, visibility: 'private'}}})]);
        const event = {type: 'gacha', key: randomUUID(), values: {character: '러너', rewards: [
            {name: '물품 A', quantity: 2, description: '설명'.repeat(800)}, {name: '물품 B', quantity: 3, description: '설명'.repeat(800)}
        ]}};
        const tx = await pool.connect();
        await tx.query('begin'); await enqueueSystemEvent(tx, event); await tx.query('rollback'); tx.release();
        assert.equal((await pool.query('select * from public.mastodon_event')).rowCount, 0);
        await enqueueSystemEvent(pool, event); await enqueueSystemEvent(pool, event);
        const outbox = createSystemOutbox(pool);
        const claims = await Promise.all([outbox.claim(), outbox.claim()]);
        const row = claims.find(Boolean);
        assert.equal(claims.filter(Boolean).length, 1);
        await pool.query("alter table public.mastodon_event add constraint reject_second_part check (message not like '%물품 B%')");
        await assert.rejects(outbox.prepare(row, 140), error => error.code === '23514');
        const rolledBack = (await pool.query('select * from public.mastodon_event')).rows;
        assert.equal(rolledBack.length, 1);
        assert.equal(rolledBack[0].message, row.message);
        assert.equal(rolledBack[0].post_payload.prepared, undefined);
        await pool.query('alter table public.mastodon_event drop constraint reject_second_part');
        const prepared = await outbox.prepare(row, 140);
        const parts = (await pool.query('select * from public.mastodon_event order by id')).rows;
        assert.equal(parts.length, 2);
        assert.ok(parts.every(part => Array.from(part.message).length <= 140 && part.visibility === 'private'));
        assert.equal(new Set(parts.map(part => part.dedupe_key)).size, 2);
        await outbox.prepare(prepared, 140);
        assert.equal((await pool.query('select * from public.mastodon_event')).rowCount, 2);
        await outbox.finish(prepared, {remoteId: '123'});
        await pool.query("update public.mastodon_event set attempt_at=clock_timestamp()-interval '6 seconds'");
        const next = await Promise.all([outbox.claim(), outbox.claim()]);
        assert.equal(next.filter(Boolean).length, 1);
        assert.notEqual(next.find(Boolean).id, row.id);
        await outbox.finish(next.find(Boolean), {error: 'DELIVERY_UNCERTAIN'});
        assert.equal((await pool.query("select * from public.mastodon_event where status='SENT'")).rowCount, 1);
        assert.equal((await pool.query("select * from public.mastodon_event where status='FAILED' and not delivery_enabled")).rowCount, 1);
    } finally {
        await raw.query('drop schema ' + schema + ' cascade');
        await raw.end();
    }
});

import {createSystemFeedRepository} from '../src/modules/public-content/system-feed.js';
import {sendSystemPost} from '../src/modules/mastodon-system/sender.js';

test('sent feed uses the committed outbox across instances and syncs edits, removals and visibility without resending', {skip:!process.env.ISOLATED_PG_CONFIG}, async()=>{
 const raw=createIsolatedPool(),schema='feed_db_'+randomUUID().replaceAll('-','');
 const query=(sql,args)=>raw.query(sql.replaceAll('public.',schema+'.'),args);
 try{
  await raw.query('create schema '+schema);
  await raw.query('create table '+schema+'.mastodon_event(like public.mastodon_event including all); create table '+schema+'.system_config(like public.system_config including all)');
  await query(fs.readFileSync(new URL('../../supabase/migrations/20261116021026_system_feed_realtime_signal.sql',import.meta.url),'utf8'));
  const policy={enabled:true,accountId:'123',noticeTag:null,eventTag:null,limit:1,publicOnly:true,excludeReplies:true,excludeBoosts:true};
  await query("insert into public.system_config(config_key,config_value) values('operating_homepage',$1)",[JSON.stringify(policy)]);
  const env={MASTODON_SYSTEM_POSTING_ENABLED:'true',MASTODON_SYSTEM_ACCESS_TOKEN:'fixture',MASTODON_SYSTEM_ACCOUNT_ID:'123'};
  const account={id:'123',username:'System',acct:'System'};
  const post={id:'1000000000000000001',account,visibility:'private',content:'<p>original</p>'};
  let now=Date.now(),posts=[post],reads=0;
  const feed=()=>createSystemFeedRepository({query},{env,now:()=>now,fetcher:async(url,options)=>{
   assert.equal(options.method,undefined);
   reads++;
   return Response.json(url.endsWith('verify_credentials')?account:posts);
  }});
  const read=(before=null)=>feed().getSystemFeed('activity',before,{includeFollowers:true});
  const insert=async key=>(await query("insert into public.mastodon_event(event_type,message,status,dedupe_key,visibility,lease_token,post_payload) values('dice','original','PENDING',$1,'private',gen_random_uuid(),jsonb_build_object('prepared',true)) returning *",[key])).rows[0];
  const row=await insert('pending');
  await insert('never-sent');
  await query("update public.mastodon_event set status='FAILED',remote_status_id='777',sent_at=now() where dedupe_key='never-sent'");
  const empty=await read();
  assert.deepEqual(empty.records,[]);
  await feed().reconcileSentFeed();
  assert.equal(reads,0);
  const outbox=createSystemOutbox({query});
  const publish=async(event,body)=>sendSystemPost({...outbox,claim:async()=>({...event,post_payload:null})},env,{
   fetcher:async url=>Response.json(url.endsWith('verify_credentials')?account:body)
  });
  assert.equal((await publish(row,post)).state,'SENT');
  const first=await read();
  assert.notEqual(first.revision,empty.revision);
  assert.deepEqual(first.records.map(r=>r.id),[post.id]);
  assert.equal(first.records[0].text,'original');
  assert.equal(reads,0);
  const older={...post,id:'999999999999999999',visibility:'unlisted'};
  await publish(await insert('older'),older);
  await publish(await insert('duplicate'),older);
  const paged=await read();
  assert.equal(paged.nextBefore,post.id);
  const second=await read(paged.nextBefore);
  assert.deepEqual(second.records.map(r=>r.id),[older.id]);
  assert.equal(second.nextBefore,null);
  assert.equal(reads,0);
  posts=[post,older];
  now+=310000;
  await feed().reconcileSentFeed();
  assert.equal((await read()).revision,paged.revision);
  assert.equal(reads,2);
  now+=310000;
  posts=[{...post,content:'<p>edited</p>'},{...older,visibility:'direct'}];
  await feed().reconcileSentFeed();
  const edited=await read();
  assert.notEqual(edited.revision,paged.revision);
  assert.equal(edited.records[0].text,'edited');
  assert.equal(edited.nextBefore,null);
  now+=310000;
  posts=[];
  await feed().reconcileSentFeed();
  assert.deepEqual((await read()).records,[]);
  const original=(await query('select status,message,post_payload from public.mastodon_event where id=$1',[row.id])).rows[0];
  assert.equal(original.status,'SENT');
  assert.equal(original.message,'original');
  assert.equal(original.post_payload.prepared,true);
  assert.equal(reads,6);
 }finally{await raw.query('drop schema if exists '+schema+' cascade');await raw.end();}
});
