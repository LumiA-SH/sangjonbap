import {useEffect, useRef, useState} from 'react';
import {api, apiUrl} from './api/client';

export default function useAvatarRecovery(character, setCharacter, enabled, busy) {
  const attempt = useRef(null);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState(null);
  const id = character?.id;
  const source = character?.profile_image_url;
  const [reason, setReason] = useState(() => {
    const [path, query] = window.location.hash.split('?');
    return path === '#game/character' ? new URLSearchParams(query).get('avatar') : null;
  });

  useEffect(() => {
    if (reason) window.history.replaceState(window.history.state, '', '#game/character');
  }, [reason]);

  useEffect(() => {
    if (!enabled || !id) {
      attempt.current = null;
      setResult(null);
    }
  }, [enabled, id]);

  async function recover(failedUrl) {
    if (!enabled || !id || !source || failedUrl !== source) return;
    // Home and character portraits are mounted together. Retry only once, even if the replacement fails.
    const previous = attempt.current;
    if (previous?.id === id && previous.replacement === source) {
      setResult({id, source, status: 'failed'});
      return;
    }
    if (previous?.id === id && previous.source === source) return;
    const request = {id, source};
    attempt.current = request;
    setResult(null);
    try {
      const data = await api('/auth/mastodon/avatar', {method: 'POST', background: true});
      if (attempt.current !== request || String(data.id) !== String(id)) return;
      const next = data.profile_image_url;
      if (!next) {
        setResult({id, source, status: 'failed'});
        return;
      }
      request.replacement = next;
      if (next === source) {
        // A transient image failure may leave the URL unchanged. Retry the image once.
        setReload(value => value + 1);
        return;
      }
      setCharacter(current => current?.id === id && current.profile_image_url === source
          ? {...current, profile_image_url: next} : current);
      setReason(null);
      setResult({id, source, replacement: next});
    } catch (error) {
      if (attempt.current !== request) return;
      const reauth = ['AVATAR_REAUTH_REQUIRED', 'AVATAR_ACCOUNT_MISMATCH'].includes(error.code);
      setResult({id, source, status: reauth ? 'reauth' : 'failed'});
    }
  }

  const status = enabled && result?.id === id && result?.source === source ? result?.status : null;
  let notice = null;
  if (status === 'reauth') {
    notice = (
      <form action={apiUrl('/auth/mastodon/avatar/reauth')} method="post" className="avatar-recovery">
        {reason && <span role="alert">{reason === 'mismatch' ? '연결된 마스토돈 계정으로 인증해 주세요.' : '인장 인증을 완료하지 못했습니다.'}</span>}
        <button type="submit" disabled={busy}>마스토돈 인장 재인증</button>
      </form>
    );
  } else if (status === 'failed') {
    notice = (
      <div className="avatar-recovery">
        <button type="button" disabled={busy} onClick={() => {
          attempt.current = null;
          recover(source);
        }}>인장 다시 불러오기</button>
      </div>
    );
  }
  return {recover, notice, reload, updated: result?.replacement && result.id === id && result.replacement === source ? result : null};
}
