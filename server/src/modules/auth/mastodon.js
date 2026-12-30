import {timed} from '../../shared/performance.js';
import {Router} from 'express';
import {randomBytes,createHash} from 'node:crypto';
import {readAvatarCredential,setAvatarCredential} from './avatar-credential.js';
import {AppError,ok} from '../../shared/http.js';
import {digest,readCookie,secureCookie,sessionCookie} from './oauth-session.js';

const stateCookie='__Host-sangjonbap-oauth';
export function mastodonRoutes(config,repository,sessions,{fetchImpl=fetch}={}) {
    const requestMastodon = (...args) => timed('externalMs', () => fetchImpl(...args));
    const router=Router(),instance='https://survival-bob.site';
    let loginWindow=Date.now(),loginStarts=0;
    const fail=(code,message,status=400)=>{throw new AppError(status,code,message);};
    router.use((req,res,next)=>{res.set('Referrer-Policy','no-referrer');next();});
    const start=async(req,res)=>{
        const refresh=req.method==='POST';
        if(Date.now()-loginWindow>=60000){loginWindow=Date.now();loginStarts=0;}
        if(++loginStarts>60)fail('RATE_LIMIT','잠시 후 다시 로그인하세요.',429);
        if(Object.keys(req.query).length)fail('INVALID_REDIRECT','로그인 경로에는 추가 매개변수를 사용할 수 없습니다.');
        const state=(refresh?'avatar-':'')+randomBytes(32).toString('hex');
        const verifier=randomBytes(32).toString('base64url');
        const proof=refresh?digest(verifier+':'+req.auth.token):digest(verifier);
        await repository.saveOAuthState(digest(state),proof);
        res.cookie(stateCookie,verifier,{...secureCookie,maxAge:300000});
        const url=new URL(instance+'/oauth/authorize');
        url.search=new URLSearchParams({response_type:'code',client_id:config.oauthClientId,redirect_uri:config.oauthRedirect,
            scope:'profile',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
        res.redirect(refresh?303:302,url.href);
    };
    router.get('/login',start);
    router.post('/avatar/reauth',sessions.require,start);

    async function verifyProfile(accessToken) {
        const account=await requestMastodon(instance+'/api/v1/accounts/verify_credentials',{
            redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:`Bearer ${accessToken}`}
        });
        if([401,403].includes(account.status))fail('AVATAR_REAUTH_REQUIRED','마스토돈에서 본인 인증을 해 주세요.',409);
        if(!account.ok)throw new Error('identity');
        const identity=await account.json();
        if(typeof identity.id!=='string'||!/^\d{1,100}$/.test(identity.id))throw new Error('identity format');
        return identity;
    }

    // Only a broken image should trigger this request. Bound retries across tabs on the same worker.
    const attempts=new Map();
    router.post('/avatar',sessions.require,async(req,res)=>{
        const token=await readAvatarCredential(req,config.oauthClientSecret);
        if(!token)fail('AVATAR_REAUTH_REQUIRED','마스토돈에서 본인 인증을 해 주세요.',409);
        const now=Date.now();
        for(const [id,until] of attempts)if(until<=now)attempts.delete(id);
        if(attempts.has(req.auth.user.id))fail('RATE_LIMIT','잠시 후 인장을 다시 확인해 주세요.',429);
        attempts.set(req.auth.user.id,now+15000);
        let identity;
        try {
            identity=await verifyProfile(token);
        } catch(error) {
            if(error instanceof AppError)throw error;
            fail('AVATAR_UNAVAILABLE','마스토돈 인장을 확인하지 못했습니다.',502);
        }
        const {id,profile_image_url}=await repository.refreshOAuthAvatar(digest(req.auth.token),'survival-bob.site',identity.id,identity);
        ok(res,{id,profile_image_url});
    });
    router.get('/callback',async(req,res)=>{
        const {state,code,error}=req.query,verifier=readCookie(req,stateCookie);
        const current=readCookie(req,sessionCookie);
        const refresh=typeof state==='string'&&state.startsWith('avatar-');
        const proof=refresh?digest(verifier+':'+current):digest(verifier||'');
        res.clearCookie(stateCookie,secureCookie);
        if(typeof state!=='string'||!/^(?:avatar-)?[a-f0-9]{64}$/.test(state)||!verifier||!/^[A-Za-z0-9_-]{43}$/.test(verifier)||
            !await repository.consumeOAuthState(digest(state),proof))fail('OAUTH_STATE_INVALID','로그인 요청이 만료되었거나 일치하지 않습니다. 다시 로그인하세요.');
        if(error)fail('OAUTH_DENIED','Mastodon 로그인이 취소되었습니다.');
        if(typeof code!=='string'||!code||code.length>2048)fail('OAUTH_CODE_INVALID','인증 코드가 없습니다.');
        let identity,token;
        try {
            const response=await requestMastodon(instance+'/oauth/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
                headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',
                    client_id:config.oauthClientId,client_secret:config.oauthClientSecret,redirect_uri:config.oauthRedirect,code,code_verifier:verifier})});
            if(!response.ok)throw new Error('token');
            token=await response.json();
            if(typeof token.access_token!=='string'||!token.access_token||token.token_type?.toLowerCase()!=='bearer'||
                typeof token.scope!=='string'||!token.scope.split(/\s+/).includes('profile'))throw new Error('token format');
            identity=await verifyProfile(token.access_token);
        } catch {fail('OAUTH_EXCHANGE_FAILED','인증 서버 확인에 실패했습니다. 다시 로그인하세요.',502);}
        if(refresh){
            const {remaining}=await repository.refreshOAuthAvatar(digest(current),'survival-bob.site',identity.id,identity);
            await setAvatarCredential(res,config.oauthClientSecret,current,token,remaining);
            return res.redirect(303,config.origin+'/#game/character');
        }
        const user=await repository.resolveOAuthUser('survival-bob.site',identity.id,{
            display_name:identity.display_name,username:identity.username,avatar:identity.avatar,avatar_static:identity.avatar_static
        });
        await sessions.revoke(current);
        const session=await sessions.issue(user);
        res.cookie(sessionCookie,session.token,{...secureCookie,maxAge:session.expiresIn*1000});
        await setAvatarCredential(res,config.oauthClientSecret,session.token,token,session.expiresIn);
        res.redirect(303,config.origin+'/');
    },(error,req,res,next)=>{
        // Only callback failures use this fixed destination; never forward query or error text.
        if(res.headersSent)return next(error);
        const allowed=new Set(['OAUTH_STATE_INVALID','OAUTH_DENIED','OAUTH_CODE_INVALID','OAUTH_EXCHANGE_FAILED','USER_UNAVAILABLE','OAUTH_IDENTITY_CONFLICT']);
        const code=allowed.has(error?.code)?error.code:'OAUTH_LOGIN_FAILED';
        res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
        if(typeof req.query.state==='string'&&req.query.state.startsWith('avatar-')){
            const reason=error?.code==='AVATAR_ACCOUNT_MISMATCH'?'mismatch':'failed';
            return res.redirect(303,config.origin+'/#game/character?avatar='+reason);
        }
        res.redirect(303,'https://survivalbob.site/#oauth_error='+code);
    });
    return router;
}
