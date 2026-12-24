import {useEffect, useRef, useState} from 'react';
import {api} from '../api/client';

const toLocal = value => {
 if (!value) return '';

 const d = new Date(new Date(value).getTime() + 9 * 3600000);
 return d.toISOString().slice(0, 16);
};

const toIso = value => value ? value + ':00+09:00' : null;

export default function ContentAdminPanel({kind, onDenied}) {
 const [loaded, setLoaded] = useState(null);
 const [draft, setDraft] = useState(null);
 const [message, setMessage] = useState('');
 const [busy, setBusy] = useState(false);
 const pending = useRef(false);
 const isSchedule = kind === 'schedule';
 const addLabel = isSchedule ? '일정 추가' : kind === 'notice' ? '공지 추가' : '안내 항목 추가';
 const saveLabel = isSchedule ? '일정 저장' : kind === 'notice' ? '공지 저장' : '안내 저장';

 async function work(f) {
  if (pending.current) return;

  pending.current = true;
  setBusy(true);
  setMessage('');

  try {
   await f();
  } catch (e) {
   setMessage(`${e.code || 'ERROR'}: ${e.message}`);
   if ([401, 403].includes(e.status)) onDenied?.(e.message);
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 async function load() {
  const r = await api('/admin/content/' + kind);
  setLoaded(r);
  setDraft(['system','notice'].includes(kind) && r.content.items.length === 0 ? {...r.content, items:[{id:crypto.randomUUID(),title:'',body:'',published:false,order:0}]} : r.content);
 }

 useEffect(() => {
  work(load);
 }, []); // eslint-disable-line react-hooks/exhaustive-deps

 const update = (index, key, value) => {
  setDraft(old => index === null ? {
   ...old,
   [key]: value
  } : {
   ...old,
   items: old.items.map((r, i) => i === index ? {...r, [key]: value} : r)
  });
 };

 const editor = (row, index) => (
     <fieldset disabled={busy}>
      <legend>
       {index === null ? (isSchedule ? '기본 일정' : '전체 안내') : (isSchedule ? '일정 ' : '항목 ') + (index + 1)}
      </legend>

      {isSchedule && (
          <div className="schedule-category" role="group" aria-label="일정 분류">
           <span>일정 분류</span>
           {['이벤트', '스토리'].map(category => (
               <button key={category} type="button" aria-pressed={(row.category || '이벤트') === category} onClick={() => update(index, 'category', category)}>
                {category}
               </button>
           ))}
           {row.category === '공지' && <small>현재 공지로 등록되어 있습니다. 선택하면 분류가 변경됩니다.</small>}
          </div>
      )}

      <label>
       {isSchedule ? '일정 제목' : '제목'}
       <input maxLength={100} required={row.published} value={row.title} onChange={e => update(index, 'title', e.target.value)}/>
      </label>

      <label>
       {isSchedule ? '일정 내용' : '내용'}
       <textarea rows={12} maxLength={3000} value={row.body} onChange={e => update(index, 'body', e.target.value)}/>
      </label>

      <label>
       공개
       <input type="checkbox" checked={row.published} onChange={e => update(index, 'published', e.target.checked)}/>
      </label>

      {index !== null && (
          <label>
           표시 순서
           <input type="number" min="0" max="2147483647" step="1" required value={row.order} onChange={e => update(index, 'order', e.target.value === '' ? '' : Number(e.target.value))}/>
          </label>
      )}

      {isSchedule && (
          <>
           {['startAt', 'endAt'].map(key => (
               <label key={key}>
                {key === 'startAt' ? '시작' : '종료'} (KST)
                <input type="datetime-local" min="2000-01-01T00:00" max="9999-12-31T23:59" required={row.published} value={toLocal(row[key])} onChange={e => update(index, key, toIso(e.target.value))}/>
               </label>
           ))}
          </>
      )}

      {index !== null && (
          <button type="button" onClick={() => setDraft(old => ({
           ...old,
           items: old.items.filter((_, i) => i !== index)
          }))}>{isSchedule ? '일정 제거' : '항목 제거'}</button>
      )}
     </fieldset>
 );

 async function save(e) {
  e.preventDefault();

  await work(async () => {
   if (!window.confirm(isSchedule ? '변경 전후와 공개 범위를 확인하고 일정을 저장합니까?' : '변경 전후와 공개 범위를 확인하고 안내를 저장합니까?')) return;

   const r = await api('/admin/content/' + kind, {
    method: 'PATCH',
    body: {
     content: draft,
     expectedVersion: loaded.version,
     requestKey: crypto.randomUUID()
    }
   });

   setLoaded(r);
   setDraft(r.content);
   setMessage('저장 성공');
  });
 }

 function addItem() {
  setDraft(old => ({
   ...old,
   items: [
    ...old.items,
    {
     id: crypto.randomUUID(),
     title: '',
     body: '',
     published: false,
     order: old.items.length,
     ...(isSchedule ? {startAt: null, endAt: null, category: '이벤트'} : {})
    }
   ]
  }));
 }

 return (
     <section className="admin-operations-page admin-content-editor">

      <button disabled={busy} onClick={() => work(load)}>저장된 내용 다시 조회</button>

      <p>본문은 일반 텍스트로 표시합니다. 미등록 내용은 작성하지 않았으며, 비공개 항목은 방문자에게 전달하지 않습니다. 전체 내용은 UTF-8 12KB, 항목은 최대 20개입니다.</p>

      {isSchedule && (
          <p>일정마다 이벤트 또는 스토리를 선택하세요. 공개한 항목만 러닝 일정에 표시됩니다. 시작 시각 포함·종료 시각 제외로 표시합니다. 마지막 날 전체를 포함하려면 다음 날 00:00을 종료로 입력하세요. 일정은 게임 시작일·자정 초기화·Maintenance와 별개입니다.</p>
      )}

      {draft && (
          <form onSubmit={save}>
           {!['system','notice'].includes(kind) && editor(draft, null)}

           {draft.items?.map((row, i) => (
               <div key={row.id}>{editor(row, i)}</div>
           ))}

           {kind !== 'world' && (
               <button type="button" disabled={busy || draft.items.length >= 20} onClick={addItem}>{addLabel}</button>
           )}

           <details>
            <summary>변경 전후 비교</summary>
            <pre>{JSON.stringify({before: loaded.content, after: draft}, null, 2)}</pre>
           </details>

           <button disabled={busy}>{saveLabel}</button>
           <section className="admin-content-preview"><h4>게시 미리보기</h4>{[...(['system','notice'].includes(kind)?[]:[draft]),...(draft.items||[])].map((row,i)=><article key={row.id||i}><h3>{row.title||'제목 없음'}</h3><small>{isSchedule && (row.category || '이벤트') + ' · '}{row.published?'공개':'비공개'}</small><p style={{whiteSpace:'pre-wrap'}}>{row.body||'본문 없음'}</p></article>)}</section>
          </form>
      )}

      <p role="status">{busy ? '처리 중…' : message}</p>
     </section>
 );
}