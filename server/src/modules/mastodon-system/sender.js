import {feedSnapshot} from '../public-content/system-feed.js';
const instance='https://survival-bob.site';
const limits = new WeakMap();

async function instanceLimit(fetcher) {
  const cached = limits.get(fetcher);
  if (cached && cached.expires > Date.now()) return cached.value;
  let response = await fetcher(instance + '/api/v2/instance', {redirect: 'error', signal: AbortSignal.timeout(10000)});
  if (response.status === 404) response = await fetcher(instance + '/api/v1/instance', {redirect: 'error', signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw Error('POST_LIMIT_UNAVAILABLE');
  const data = await response.json();
  const value = data.configuration?.statuses?.max_characters ?? data.max_toot_chars;
  if (!Number.isInteger(value) || value < 1) throw Error('POST_LIMIT_UNAVAILABLE');
  limits.set(fetcher, {value, expires: Date.now() + 300000});
  return value;
}

// No environment file loading, logging, or frontend imports. Separate System token only.
export async function sendSystemPost(outbox,env,{fetcher=fetch}={}) {
  if(env.MASTODON_SYSTEM_POSTING_ENABLED!=='true')return {state:'HOLD'};
  const token=env.MASTODON_SYSTEM_ACCESS_TOKEN,accountId=env.MASTODON_SYSTEM_ACCOUNT_ID;
  if(typeof token!=='string'||!token.trim()||!/^\d+$/.test(accountId||''))throw Error('SYSTEM_POST_SETTINGS_REQUIRED');
  // Refuse to post from a login user's token or an unexpected account.
  let account;
  try{
    const r=await fetcher(instance+'/api/v1/accounts/verify_credentials',{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(r.ok)account=await r.json();
  }catch{}
  if(String(account?.id)!==accountId||account?.username?.toLowerCase()!=='system')throw Error('SYSTEM_ACCOUNT_UNVERIFIED');
  let row=await outbox.claim();if(!row)return {state:'IDLE'};
  if (row.post_payload) {
    let limit;
    try {
      limit = await instanceLimit(fetcher);
    } catch {
      await outbox.finish(row, {error: 'POST_LIMIT_UNAVAILABLE', retry: true});
      return {state: 'FAILED', reason: 'POST_LIMIT_UNAVAILABLE'};
    }
    try {
      row = await outbox.prepare(row, limit);
    } catch {
      await outbox.finish(row, {error: 'POST_PREPARATION_FAILED'});
      return {state: 'FAILED', reason: 'POST_PREPARATION_FAILED'};
    }
  }
  let response;
  try{
    response=await fetcher(instance+'/api/v1/statuses',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':row.dedupe_key},
      body:JSON.stringify({status:row.message,visibility:row.visibility})});
  }catch{
    await outbox.finish(row,{error:'DELIVERY_UNCERTAIN'});return {state:'FAILED',reason:'DELIVERY_UNCERTAIN'};
  }
  if(response.status===429){
    const header=response.headers.get('retry-after');const seconds=Number(header);
    const reset=Date.parse(response.headers.get('x-ratelimit-reset')||'');
    const when=Date.parse(header||'');
    const requested=header&&Number.isFinite(seconds)?seconds:Number.isFinite(when)?(when-Date.now())/1000:Number.isFinite(reset)?(reset-Date.now())/1000:86400;
    const delay=Math.max(300,Math.min(604800,Math.ceil(requested)));
    await outbox.finish(row,{error:'RATE_LIMITED',retry:true,delay});return {state:'FAILED',reason:'RATE_LIMITED'};
  }
  if(!response.ok){
    // 5xx can be an acknowledgement loss: manual reconciliation, not blind retry.
    const reason=response.status>=500?'DELIVERY_UNCERTAIN':'POST_REJECTED';
    await outbox.finish(row,{error:reason});return {state:'FAILED',reason};
  }
  let body;try{body=await response.json();}catch{}
  if(typeof body?.id!=='string'||!/^\d+$/.test(body.id)){
    await outbox.finish(row,{error:'DELIVERY_UNCERTAIN'});return {state:'FAILED',reason:'DELIVERY_UNCERTAIN'};
  }
  const snapshot = feedSnapshot(body, accountId, row.message, Date.now());
  await outbox.finish(row,{remoteId:body.id,snapshot});
  return {state:'SENT'};
}
