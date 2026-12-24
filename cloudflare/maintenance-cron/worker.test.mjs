import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{runScheduled,MIDNIGHT,RETRY,POSTS,kstDate} from './worker.mjs';
const secret='fake-maintenance-secret-for-tests-only',env={MAINTENANCE_SECRET:secret};
const event={cron:RETRY,scheduledTime:Date.parse('2026-11-08T15:00:00Z')};
const response=(status,body)=>new Response(JSON.stringify(body),{status});
const good=url=>response(200,{ok:true,data:url.endsWith('daily-reset')?{reset:{completed:[]}}:{expired:2,result:{expired:2,failed:0,deferred:0}}});
const options={log:()=>{}};
test('KST boundary',()=>{assert.equal(kstDate(event.scheduledTime),'2026-11-09');assert.equal(kstDate(event.scheduledTime-1),'2026-11-08');});
test('two independent paths and request contract',async()=>{const calls=[];const out=await runScheduled(event,env,{...options,fetcher:async(u,o)=>{calls.push(u);assert.equal(o.headers['x-maintenance-secret'],secret);assert.equal(o.headers.Origin,undefined);assert.equal(o.redirect,'manual');assert.equal(o.method,'POST');assert.equal(o.body,'{}');return good(u);}});assert.equal(calls.length,2);assert.ok(calls.every(u=>u.startsWith('https://jqlpjpixvxjmewwfidps.supabase.co/functions/v1/maintenance/')));assert.deepEqual(out.map(x=>x.status),['SKIPPED','OK']);});
test('midnight only daily; unknown event ignored',async()=>{let n=0;const deps={...options,fetcher:async u=>{n++;return good(u);}};await runScheduled({...event,cron:MIDNIGHT},env,deps);assert.equal(n,1);await runScheduled({...event,cron:'unknown'},env,deps);assert.equal(n,1);});
test('missing secret makes no calls',async()=>{const out=await runScheduled(event,{}, {...options,fetcher:()=>{throw Error('must not call');}});assert.ok(out.every(x=>x.status==='CONFIG_ERROR'));});
for(const status of [401,403,503])test(`HTTP ${status} not success`,async()=>{const out=await runScheduled(event,env,{...options,fetcher:async()=>response(status,{ok:true})});assert.ok(out.every(x=>x.status==='FAILED'));});
for(const code of ['MAINTENANCE_CONCURRENCY_HOLD','DAILY_RESET_START_HOLD','DAILY_RESET_ACTIVITY_HOLD'])test(code,async()=>{const out=await runScheduled(event,env,{...options,fetcher:async()=>response(503,{ok:false,error:{code}})});assert.ok(out.every(x=>x.status==='HOLD'));});
test('partial failure independent of daily success',async()=>{const out=await runScheduled(event,env,{...options,fetcher:async u=>u.endsWith('daily-reset')?good(u):response(503,{ok:false,error:{code:'MAINTENANCE_PARTIAL_FAILURE'},data:{expired:3,failed:1}})});assert.deepEqual(out.map(x=>x.status),['SKIPPED','PARTIAL_FAILURE']);assert.equal(out[1].expired,3);});
test('network error secret redaction and next tick retry',async()=>{let n=0;const logs=[];const deps={log:e=>logs.push(e),fetcher:async u=>{n++;if(n<=2)throw Error(secret);return good(u);}};const first=await runScheduled(event,env,deps);assert.ok(first.every(x=>x.status==='NETWORK_ERROR'));assert.equal(n,2);await runScheduled(event,env,deps);assert.equal(n,4);assert.ok(!JSON.stringify(logs).includes(secret));});
test('timeout independent; no immediate retries',async()=>{let n=0;const out=await runScheduled(event,env,{...options,timeoutMs:5,fetcher:u=>{n++;return u.endsWith('daily-reset')?new Promise(()=>{}):Promise.resolve(good(u));}});assert.deepEqual(out.map(x=>x.status),['TIMEOUT','OK']);assert.equal(n,2);});
test('malformed JSON and invalid success contract',async()=>{for(const fetcher of [async()=>new Response('<html>'),async()=>response(200,{ok:true}),async()=>response(200,{ok:false})]){const out=await runScheduled(event,env,{...options,fetcher});assert.ok(out.every(x=>x.status!=='OK'));}});
test('untrusted fields never logged',async()=>{const logs=[];await runScheduled(event,env,{log:e=>logs.push(e),fetcher:async()=>response(503,{ok:false,error:{code:secret,message:secret},data:{headers:secret}})});assert.ok(!JSON.stringify(logs).includes(secret));});
test('duplicate events forwarded; DB remains dedup authority',async()=>{let n=0;await Promise.all([1,2].map(()=>runScheduled(event,env,{...options,fetcher:async u=>{n++;return good(u);}})));assert.equal(n,4);});
test('external HTTP never schedules work',async()=>{assert.equal((await worker.fetch(new Request('https://invalid/run',{method:'POST'}))).status,404);});

test('approved half-hour expression executes both paths; retired five-minute trigger is ignored',async()=>{assert.equal(RETRY,'*/30 * * * *');let calls=0;const deps={...options,fetcher:async u=>{calls++;return good(u);}};await runScheduled({...event,cron:'*/30 * * * *'},env,deps);assert.equal(calls,2);await runScheduled({...event,cron:'*/5 * * * *'},env,deps);assert.equal(calls,2);});

test('posting is opt-in and independent; HOLD is never success',async()=>{
 const urls=[];const deps={log:()=>{},fetcher:async url=>{urls.push(url);return url.endsWith('/system-posts')?response(503,{ok:false,error:{code:'SYSTEM_POST_HOLD'}}):good(url);}};
 await runScheduled(event,env,deps);assert.equal(urls.length,2);urls.length=0;
 const result=await runScheduled({...event,cron:POSTS},{...env,SYSTEM_POSTING_SCHEDULE_ENABLED:'true'},deps);assert.equal(urls.length,1);assert.equal(result.find(r=>r.operation==='system-posts').status,'HOLD');
});

test('posting minute never invokes gameplay; half-hour stays gameplay-only',async()=>{
 const calls=[];const enabled={...env,SYSTEM_POSTING_SCHEDULE_ENABLED:'true'};
 await runScheduled({...event,cron:POSTS},enabled,{log:()=>{},fetcher:async u=>{calls.push(u);return response(200,{ok:true,data:{state:'SENT',sent:5,attempted:5}});}});
 assert.deepEqual(calls,['https://jqlpjpixvxjmewwfidps.supabase.co/functions/v1/maintenance/system-posts']);
 calls.length=0;await runScheduled(event,enabled,{log:()=>{},fetcher:async u=>{calls.push(u);return good(u);}});assert.equal(calls.length,2);assert.ok(calls.every(u=>!u.endsWith('/system-posts')));
});

test('scheduled calls use the database region without retries', async () => {
 const regions = [];
 await runScheduled({cron: MIDNIGHT, scheduledTime: 0}, {MAINTENANCE_SECRET: 'x'.repeat(40)}, {
  log() {},
  async fetcher(url, options) {
   regions.push(options.headers['x-region']);
   return new Response('{}', {status: 503});
  }
 });
 assert.deepEqual(regions, ['ap-northeast-1']);
});
