import {useEffect, useState} from 'react';
import {api} from '../api/client';
import './public.css';
import ScheduleCalendar from './ScheduleCalendar';

export const kst = value => value
    ? new Intl.DateTimeFormat('ko-KR', {
 timeZone: 'Asia/Seoul',
 year: 'numeric',
 month: '2-digit',
 day: '2-digit',
 hour: '2-digit',
 minute: '2-digit',
 hourCycle: 'h23'
}).format(new Date(value))
    : '미정';

export default function GuidePage({kind}) {
 const [data, setData] = useState(null);
 const [error, setError] = useState('');
 const [attempt, setAttempt] = useState(0);

 useEffect(() => {
  let live = true;
  setData(null);
  setError('');

  const load = () => api('/public/guides/' + kind)
      .then(r => {
       if (live) {
        setData(r);
        setError('');
       }
      })
      .catch(e => {
       if (live) {
        setData(null);
        setError(e.message);
       }
      });

  load();


  return () => {
   live = false;
  };
 }, [kind, attempt]);

 if (kind === 'schedule' && data) {
  return <ScheduleCalendar data={data} refresh={() => setAttempt(n => n + 1)}/>;
 }

 return (
     <section className="survival-card public-content">
      <h2>{{world: '세계관 안내', system: '시스템 안내', schedule: '러닝 일정'}[kind]}</h2>

      {error ? (
          <p role="alert">
           {error}
           <button onClick={() => setAttempt(n => n + 1)}>다시 불러오기</button>
          </p>
      ) : !data ? (
          <p role="status">안내를 불러오는 중…</p>
      ) : !data.content || (kind === 'system' && !data.content.items.length) ? (
          <p>현재 공개된 안내가 없습니다. 운영진의 등록을 기다려 주세요.</p>
      ) : (
          <>
           {kind !== 'system' && (
               <article>
                <h3>{data.content.title}</h3>
                <p className="public-prose">{data.content.body}</p>
               </article>
           )}

           {data.content.items?.map(item => (
               <article key={item.id}>
                <h3>{item.title}</h3>
                <p className="public-prose">{item.body}</p>
               </article>
           ))}

          </>
      )}
     </section>
 );
}