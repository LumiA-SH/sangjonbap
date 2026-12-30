import {createHmac,randomBytes} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readCookie,secureCookie,avatarCookie} from './oauth-session.js';

// Bind the sealed profile credential to one random game session. Never expose it in API JSON.
function avatarKey(secret,session) {
    const key=createHmac('sha256',secret).update('sangjonbap/avatar/v1:').update(session).digest();
    return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);
}

export async function setAvatarCredential(res,secret,session,token,seconds) {
    if(token.scope.trim()!=='profile'||token.access_token.length>2048||seconds<=0){
        res.clearCookie(avatarCookie,secureCookie);
        return;
    }
    try {
        const iv=randomBytes(12);
        const key=await avatarKey(secret,session);
        const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,Buffer.from(token.access_token));
        const sealed=Buffer.concat([iv,Buffer.from(ciphertext)]).toString('base64url');
        res.cookie(avatarCookie,sealed,{...secureCookie,maxAge:seconds*1000});
    } catch {
        // A credential storage failure must not break normal game login.
        res.clearCookie(avatarCookie,secureCookie);
    }
}

export async function readAvatarCredential(req,secret) {
    const sealed=readCookie(req,avatarCookie);
    if(!sealed||sealed.length>4096)return null;
    try {
        const bytes=Buffer.from(sealed,'base64url');
        const key=await avatarKey(secret,req.auth.token);
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12)},key,bytes.subarray(12));
        return Buffer.from(plain).toString('utf8');
    } catch {
        return null;
    }
}
