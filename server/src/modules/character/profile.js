import {AppError} from '../../shared/http.js';

export function profileFields(body) {
    const fields = ['age', 'job', 'position', 'profile_url'];
    const invalid = message => { throw new AppError(400, 'INVALID_PROFILE', message); };
    if (!body || Object.keys(body).length !== fields.length ||
        fields.some(k => body[k] !== null && typeof body[k] !== 'string')) {
        invalid('프로필 항목을 확인해 주세요.');
    }
    const [age, job, position, url] = fields.map(k => body[k]?.trim() || null);
    if (age && !/^[0-9]+$/.test(age)) invalid('나이는 숫자로 입력해 주세요.');
    if (position && !['T', 'M', 'B'].includes(position)) invalid('포지션을 확인해 주세요.');
    if (url) {
        let parsed;
        try { parsed = new URL(url); } catch { invalid('올바른 링크를 입력해 주세요.'); }
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
            invalid('로그인 정보가 없는 HTTP 또는 HTTPS 링크를 입력해 주세요.');
        }
    }
    return {age, job, position, profile_url: url};
}

export async function saveProfile(client, id, profile) {
    const result = await client.query(
        'update public.game_character set age=$1,job=$2,position=$3,profile_url=$4 where id=$5 returning age,job,position,profile_url',
        [profile.age, profile.job, profile.position, profile.profile_url, id]
    );
    return result.rows[0];
}
