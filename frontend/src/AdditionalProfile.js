import {useState} from 'react';
import {api} from './api/client';

export function ProfileInfo({character}) {
    const url = character.profile_url;
    const link = /^https?:\/\//i.test(url || '') &&
        <a href={url} target="_blank" rel="noopener noreferrer">프로필 열기 ↗</a>;
    return (
        <dl className="survival-character-extra-grid">
            {[['나이', character.age], ['직업', character.job], ['포지션', character.position], ['외부 프로필', link]].map(([label, value]) => (
                <div key={label}>
                    <dt>{label}</dt>
                    <dd style={{overflowWrap: 'anywhere'}}>{value || '미등록'}</dd>
                </div>
            ))}
        </dl>
    );
}

export default function AdditionalProfile({character, admin = false, disabled, onSaved}) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    async function save(event) {
        event.preventDefault();
        if (busy || disabled) return;
        const body = Object.fromEntries(new FormData(event.currentTarget));
        setBusy(true);
        setMessage('');
        try {
            if (admin) body.requestKey = crypto.randomUUID();
            const path = admin ? '/admin/characters/' + character.id + '/profile' : '/characters/me/profile';
            const result = await api(path, {method: 'PATCH', body});
            const {age, job, position, profile_url} = result.character;
            onSaved({age, job, position, profile_url});
            setMessage('추가 프로필을 저장했습니다.');
        } catch (error) {
            setMessage(error.message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <details className="survival-character-extra">
            <summary>추가 프로필 정보</summary>
            <p>저장한 내용은 공개 캐릭터 페이지에 표시됩니다. 비워 두면 미등록으로 저장됩니다.</p>
            <form onSubmit={save} onChange={() => setMessage('')}>
                <fieldset className="survival-character-extra-grid" disabled={busy || disabled}>
                    <label>나이<input name="age" type="number" min="0" step="1" defaultValue={character.age ?? ''}/></label>
                    <label>직업<input name="job" defaultValue={character.job ?? ''}/></label>
                    <label>포지션
                        <select name="position" defaultValue={character.position ?? ''}>
                            <option value="">미등록</option>
                            {['T', 'M', 'B'].map(value => <option key={value}>{value}</option>)}
                        </select>
                    </label>
                    <label>외부 프로필 URL<input type="url" name="profile_url" placeholder="https://" defaultValue={character.profile_url ?? ''}/></label>
                </fieldset>
                <button type="submit" disabled={busy || disabled}>프로필 저장</button>
                <span role="status">{message}</span>
            </form>
        </details>
    );
}
