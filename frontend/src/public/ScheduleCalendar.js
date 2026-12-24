import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import './ScheduleCalendar.css';

const week = [...'일월화수목금토'];
const categories = ['스토리', '이벤트', '공지'];
const states = {UPCOMING: '예정', ONGOING: '진행 중', ENDED: '종료'};
const dayMs = 86400000;
const kstTime = value => new Date(new Date(value).getTime() + 9 * 3600000).toISOString();
const dateKey = time => new Date(time).toISOString().slice(0, 10);
const onDay = (item, day) => (!item.start || item.start < day + 'T24') && (!item.end || item.end > day + 'T00:00:00.000Z');

function calendarItem(row) {
    return {
        ...row,
        start: row.startAt ? kstTime(row.startAt) : '',
        end: row.endAt ? kstTime(row.endAt) : '',
        category: row.category || '이벤트'
    };
}

const byStart = (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end);

function range(item, full = false) {
    if (!item.start && !item.end) return '상시';
    const sameDay = item.start.slice(0, 10) === item.end.slice(0, 10);
    const format = (time, from) => time.slice(from, 16).replaceAll('-', '/').replace('T', ' ');
    const from = full ? 0 : 5;
    return format(item.start, from) + ' ~ ' + format(item.end, sameDay ? 11 : from);
}

function ScheduleEntry({item, full = false}) {
    return (
        <article className={'k' + categories.indexOf(item.category)}>
            <div className="row"><span className="tag">{item.category}</span><span className="muted">{states[item.state]}</span></div>
            <h3>{item.title}</h3>
            <div className="time">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                {range(item, full)}
            </div>
            {item.body && <p>{item.body}</p>}
        </article>
    );
}

function Arrow({next}) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={next ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'}/>
        </svg>
    );
}

function WeekRow({start, items, selected, pick, limit}) {
    const days = week.map((_, i) => dateKey(start + i * dayMs));
    const lists = days.map(day => items.filter(item => onDay(item, day)));
    const spans = items.map(item => {
        const active = lists.map(list => list.includes(item));
        return {item, left: active.indexOf(true), right: active.lastIndexOf(true)};
    }).filter(span => span.left >= 0)
      .sort((a, b) => (b.right - b.left) - (a.right - a.left));

    const lanes = [];
    const extra = Array(7).fill(0);
    const bars = spans.map(({item, left, right}) => {
        let lane = lanes.findIndex(row => !row.slice(left, right + 1).some(Boolean));
        if (lane < 0) lane = lanes.length;
        if (lane >= limit) {
            for (let i = left; i <= right; i++) extra[i]++;
            return null;
        }
        if (!lanes[lane]) lanes.push(Array(7).fill(false));
        lanes[lane].fill(true, left, right + 1);
        const before = item.start.slice(0, 10) < days[0];
        const after = onDay(item, dateKey(start + 7 * dayMs));
        const multi = before || after || left !== right;
        const first = item.start.slice(11, 16);
        const last = item.end.slice(11, 16);
        const classes = ['event', 'k' + categories.indexOf(item.category), left === right ? 'one' : 'long',
            before && 'prev', after && 'next', multi && !after && 'ending'];
        return (
            <span key={item.id || '@root'} aria-hidden="true" className={classes.filter(Boolean).join(' ')} style={{gridColumn: (left + 1) + ' / ' + (right + 2), gridRow: lane + 2}}>
                <em>
                    {before ? (after ? '계속' : '') : first}
                    {!multi && <span>–{last}</span>}
                    {multi && !before && <span>시작</span>}
                </em>
                <strong>{item.title}</strong>
                {multi && !after && <span className="finish">종료 <time>{last}</time></span>}
            </span>
        );
    });

    return (
        <div className="calrow" style={{'--n': Math.max(1, lanes.length), '--more': extra.some(Boolean) ? '21px' : '4px'}}>
            {days.map((day, i) => (
                <button key={day} className={day.slice(0, 7) === selected.slice(0, 7) ? 'day' : 'day off'} style={{gridColumn: i + 1}} aria-pressed={day === selected} aria-label={day + ' 일정 ' + lists[i].length + '건 ' + lists[i].map(item => range(item) + ' ' + item.title).join(', ')} onClick={() => pick(day)}>
                    <b>{Number(day.slice(8))}</b>
                    {extra[i] > 0 && <span className="more">+{extra[i]}건</span>}
                </button>
            ))}
            {bars}
        </div>
    );
}

export default function ScheduleCalendar({data, refresh}) {
    const today = kstTime(data.serverNow || Date.now()).slice(0, 10);
    const [selected, setSelected] = useState(today);
    const [limit, setLimit] = useState(window.innerWidth <= 650 ? 2 : 4);
    const [compact, setCompact] = useState(false);
    const calendar = useRef(null);
    const details = useRef(null);
    const touch = useRef(null);
    const anchor = useRef(null);
    const date = new Date(selected + 'T00:00:00Z');
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const monthLabel = year + '년 ' + (month + 1) + '월';
    const first = Date.UTC(year, month, 1);
    const start = first - new Date(first).getUTCDay() * dayMs;
    const rows = Math.ceil((Date.UTC(year, month + 1, 1) - start) / (7 * dayMs));
    const sunday = date.getTime() - date.getUTCDay() * dayMs;
    const entries = data.content ? [data.content, ...(data.content.items || [])] : [];
    const items = entries.filter(row => row.startAt && row.endAt).map(calendarItem).sort(byStart);
    const list = items.filter(item => onDay(item, selected));

    function pick(day) {
        if (day === selected) return;
        const top = details.current.getBoundingClientRect().top;
        anchor.current = compact && top <= 120 ? Math.max(96, top) : null;
        setSelected(day);
    }

    useLayoutEffect(() => {
        const panel = details.current;
        const grid = calendar.current;
        function fit() {
            panel.style.setProperty('--panel', grid.offsetHeight + 'px');
            const tail = items.length ? 0 : Math.max(0, window.innerHeight - 134 - panel.offsetHeight);
            grid.parentElement.style.setProperty('--tail', tail + 'px');
        }
        fit();
        panel.scrollTop = 0;
        if (anchor.current !== null) {
            window.scrollBy(0, panel.getBoundingClientRect().top - anchor.current);
            anchor.current = null;
        }
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, [selected, limit, items.length]);

    useEffect(() => {
        function sync() {
            const inSchedule = calendar.current.getBoundingClientRect().top <= -105
                && details.current.getBoundingClientRect().bottom > 90;
            setCompact(window.innerWidth < 1200 && inSchedule);
        }
        function resize() {
            setLimit(window.innerWidth <= 650 ? 2 : 4);
            sync();
        }
        sync();
        window.addEventListener('scroll', sync, {passive: true});
        window.addEventListener('resize', resize);
        return () => {
            window.removeEventListener('scroll', sync);
            window.removeEventListener('resize', resize);
        };
    }, []);

    function turnWeek(direction) {
        pick(dateKey(date.getTime() + direction * 7 * dayMs));
    }

    function swipe(e) {
        const end = e.changedTouches[0];
        if (!touch.current) return;
        const dx = end.clientX - touch.current.clientX;
        if (Math.abs(dx) > Math.max(40, Math.abs(end.clientY - touch.current.clientY))) turnWeek(dx < 0 ? 1 : -1);
        touch.current = null;
    }

    return (
        <div className="running-calendar">
            {compact && (
                <div className="calendar-strip">
                    <div className="compactTop">
                        <button aria-label="이전 주" onClick={() => turnWeek(-1)}><Arrow/></button>
                        <b aria-live="polite">{monthLabel}</b>
                        <button aria-label="다음 주" onClick={() => turnWeek(1)}><Arrow next/></button>
                    </div>
                    <div className="shortWeek" onTouchStart={e => {touch.current = e.touches[0];}} onTouchEnd={swipe}>
                        {week.map((label, i) => {
                            const day = dateKey(sunday + i * dayMs);
                            return <button key={day} aria-pressed={selected === day} onClick={() => pick(day)}>{label}<b>{Number(day.slice(8))}</b></button>;
                        })}
                    </div>
                </div>
            )}
            <section ref={calendar} aria-label="러닝 일정">
                <div className="tools">
                    <div className="row">
                        <h2>{monthLabel}</h2>
                        <button aria-label="이전 달" onClick={() => pick(dateKey(Date.UTC(year, month - 1, 1)))}><Arrow/></button>
                        <button aria-label="다음 달" onClick={() => pick(dateKey(Date.UTC(year, month + 1, 1)))}><Arrow next/></button>
                        <button onClick={() => pick(today)}>오늘</button>
                    </div>
                    <div className="legend">
                        {categories.filter(name => name !== '공지' || items.some(item => item.category === name)).map((name, i) => <span key={name} className={'k' + i}><i/>{name}</span>)}
                    </div>
                    <span className="chosenCount" aria-live="polite">{month + 1}/{date.getUTCDate()} · {list.length}건</span>
                </div>
                <div className="week">{week.map(day => <span key={day}>{day}</span>)}</div>
                {Array.from({length: rows}, (_, i) => (
                    <WeekRow key={i} start={start + i * 7 * dayMs} items={items} selected={selected} pick={pick} limit={limit}/>
                ))}
            </section>
            <div className="calendar-day-panel">
                <aside ref={details} aria-live="polite">
                    <div className="head">
                        <small>DAILY SCHEDULE</small>
                        <h2>{month + 1}월 {date.getUTCDate()}일 ({week[date.getUTCDay()]}) <span className="count">일정 {list.length}건</span></h2>
                    </div>
                    {list.length === 0 && <div className="empty">등록된 일정이 없습니다.</div>}
                    {list.map(item => <ScheduleEntry key={item.id || '@root'} item={item}/>)}
                </aside>
            </div>
            {items.length > 0 && (
                <section className="calendar-events" aria-label="전체 일정">
                    <div className="head">
                        <small>ALL SCHEDULES</small>
                        <h2>전체 일정 <span className="count">{items.length}건</span></h2>
                    </div>
                    <div className="calendar-event-list">
                        {items.map(item => <ScheduleEntry key={item.id || '@root'} item={item} full/>)}
                    </div>
                </section>
            )}
            <button className="calendar-refresh" onClick={refresh}>일정 새로고침</button>
        </div>
    );
}
