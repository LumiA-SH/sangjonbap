import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRaidDamage} from '../src/modules/admin/raid-repository.js';
import {attackDamage} from '../src/modules/battle/engine.js';

test('레이드 일반공격은 기존 PVE 공격식을 그대로 사용한다', () => {
    const input = {action: 'ATTACK', atk: 30, bossDef: 10, roll: 7};
    assert.equal(calculateRaidDamage(input), attackDamage(30, 10, 7));
});

test('레이드 이능공격은 일반공격 결과에 서버 등급 배율을 적용한다', () => {
    const base = attackDamage(30, 10, 7);
    assert.equal(calculateRaidDamage({action: 'ABILITY', atk: 30, bossDef: 10, roll: 7,
        abilityGrade: 'B', multiplier: 1.8}), Math.max(1, Math.floor(base * 1.8)));
});

test('방어력이 커도 최소 데미지는 1이다', () => {
    assert.equal(calculateRaidDamage({action: 'ATTACK', atk: 0, bossDef: 500, roll: 1}), 1);
});

import {calculateBossAttack, createAdminRaidRepository} from '../src/modules/admin/raid-repository.js';
import {monsterDamage} from '../src/modules/battle/engine.js';
const bossInput = (patch = {}) => ({action: 'ATTACK', atk: 20, multiplier: 1, defendable: true,
    participants: [{id: 'p1', name: '참가자', atk: 30, def: 20, response: 'HIT'}], ...patch});
const key = n => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');

test('보스 일반·특수공격은 PVE와 같고 최솟값·소수점 버림을 유지한다', () => {
    for (const multiplier of [1, 0.4, 1.7, 1000]) {
        const result = calculateBossAttack(bossInput({action: 'SPECIAL_ATTACK', multiplier}), 10, () => 0.69);
        assert.equal(result.results[0].damage, monsterDamage(20, 20, 7, multiplier));
        assert.equal(result.totalCounterDamage, 0);
        assert.equal(result.results[0].defended, null);
    }
    assert.equal(calculateBossAttack(bossInput({atk: 0}), 10, () => 0).results[0].damage, 1);
});

test('복수 대상은 판정마다 독립 난수로 방어·반격·피격을 계산한다', () => {
    const values = [0.9, 0, 0.4, 0, 0.9, 0.2, 0.7];
    let calls = 0;
    const participants = ['a', 'b', 'c'].map(id => ({id, name: id, atk: 30, def: 20, response: id === 'c' ? 'HIT' : 'DEFEND'}));
    const result = calculateBossAttack(bossInput({action: 'SPECIAL_ATTACK', multiplier: 1.5, participants}), 10, () => values[calls++]);
    assert.equal(calls, 7);
    assert.equal(result.results[0].defended, true);
    assert.equal(result.results[0].damage, 0);
    assert.equal(result.results[0].counterDamage, Math.max(1, Math.floor(attackDamage(30, 10, 5) * 0.4)));
    assert.equal(result.results[1].defended, false);
    assert.equal(result.results[1].counterDamage, 0);
    assert.equal(result.results[1].damage, monsterDamage(20, 20, 3, 1.5));
    assert.equal(result.results[2].damage, monsterDamage(20, 20, 8, 1.5));
    assert.equal(result.totalCounterDamage, result.results[0].counterDamage);
});

test('방어 불가·중복 대상·빈 대상·잘못된 수치를 거부하며 대상 수 제한은 없다', () => {
    const input = bossInput();
    assert.throws(() => calculateBossAttack({...input, defendable: false, participants: [{...input.participants[0], response: 'DEFEND'}]}, 0));
    assert.throws(() => calculateBossAttack({...input, participants: []}, 0));
    assert.throws(() => calculateBossAttack({...input, participants: [...input.participants, ...input.participants]}, 0));
    assert.throws(() => calculateBossAttack({...input, multiplier: NaN}, 0));
    const participants = Array.from({length: 150}, (_, i) => ({...input.participants[0], id: String(i)}));
    assert.equal(calculateBossAttack({...input, defendable: false, participants}, 0, () => 0).results.length, 150);
});

function raidFixture() {
    let boss = {max_hp: 1000, current_hp: 1000, def: 10, version: 0};
    const logs = [];
    let admin = true, randomCalls = 0, backup;
    const query = async (sql, params = []) => {
        if (sql === 'begin') backup = structuredClone({boss, logs});
        if (sql === 'rollback') {boss = backup.boss; logs.splice(0, logs.length, ...backup.logs);}
        if (sql.includes('daily_reset_state')) return {rows: [{start_date: null}]};
        if (sql.includes('as day')) return {rows: [{day: '2026-12-11'}]};
        if (sql.includes('public.auth_user')) return {rows: admin ? [{id: 1}] : []};
        if (sql.startsWith('select * from public.raid_boss_state')) return {rows: [{...boss}]};
        if (sql.startsWith('select id from public.action_log')) return {rowCount: logs.filter(row => row.key === params[0]).length};
        if (sql.startsWith('select detail from public.action_log')) return {rows: logs.filter(row => row.key === params[0] && row.actor === params[1] && row.type === 'RAID_BOSS_ATTACK_PREVIEW')};
        if (sql.startsWith('update public.raid_boss_state')) {boss = {...boss, current_hp: params[0], version: boss.version + 1}; return {rows: [{...boss}]};}
        if (sql.includes('insert into public.action_log')) logs.push({actor: params[1], type: params[3], detail: JSON.parse(params[7]), key: params[8]});
        else if (!['begin', 'commit', 'rollback'].includes(sql) && !sql.startsWith('set local')) assert.fail('Unexpected SQL: ' + sql);
        return {rows: []};
    };
    const client = {query, release() {}};
    return {repo: createAdminRaidRepository({query, connect: async () => client}, {random: () => {randomCalls++; return 0.5;}}),
        get boss() {return boss;}, get randomCalls() {return randomCalls;}, deny() {admin = false;}};
}

test('현재 HP만 수정하고 중복·구버전·범위 초과·비관리자를 차단한다', async () => {
    const f = raidFixture();
    const update = (currentHp, version, n) => f.repo.updateAdminRaidHp(1, {currentHp, version, requestKey: key(n)});
    await update(0, 0, 1);
    assert.equal(f.boss.current_hp, 0);
    await assert.rejects(update(0, 0, 1), {code: 'DUPLICATE_REQUEST'});
    await assert.rejects(update(20, 0, 2), {code: 'RAID_STATE_CHANGED'});
    for (const hp of [-1, 1.5, 1001]) await assert.rejects(update(hp, 1, 3), {code: 'INVALID_RAID_INPUT'});
    await update(750, 1, 4);
    assert.deepEqual(f.boss, {max_hp: 1000, current_hp: 750, def: 10, version: 2});
    f.deny();
    await assert.rejects(update(1, 2, 5), {code: 'ADMIN_REQUIRED'});
});

test('계산은 HP 미변경, 저장 결과만 적용, 재난수·다른 관리자·중복 적용 차단', async () => {
    const f = raidFixture();
    const input = bossInput(); input.participants[0].response = 'DEFEND';
    const {preview} = await f.repo.previewAdminBossAttack(1, {...input, requestKey: key(1)});
    assert.equal(f.boss.current_hp, 1000);
    assert.equal(f.boss.version, 0);
    const rolls = f.randomCalls;
    await assert.rejects(f.repo.applyAdminBossAttack(2, {calculationKey: key(1), requestKey: key(2)}), e => e.code === 'RAID_CALCULATION_NOT_FOUND');
    const applied = await f.repo.applyAdminBossAttack(1, {calculationKey: key(1), requestKey: key(3)});
    assert.equal(applied.appliedDamage, preview.totalCounterDamage);
    assert.equal(f.boss.current_hp, 1000 - preview.totalCounterDamage);
    assert.equal(f.randomCalls, rolls);
    await assert.rejects(f.repo.applyAdminBossAttack(1, {calculationKey: key(1), requestKey: key(4)}), e => e.code === 'RAID_STATE_CHANGED');
    await assert.rejects(f.repo.applyAdminBossAttack(1, {calculationKey: key(1), requestKey: key(3)}), e => e.code === 'DUPLICATE_REQUEST');
    f.deny();
    await assert.rejects(f.repo.previewAdminBossAttack(1, {...input, requestKey: key(5)}), e => e.code === 'ADMIN_REQUIRED');
});

import {createIsolatedPool} from './isolated-pool.js';
import {randomUUID} from 'node:crypto';

test('PostgreSQL raid preview and concurrent apply preserve real characters', {skip: !process.env.ISOLATED_PG_CONFIG}, async () => {
    const raw = createIsolatedPool(), schema = 'raid_helper_' + randomUUID().replaceAll('-', '');
    const rewrite = sql => sql.replaceAll('public.', schema + '.');
    const pool = {query: (sql, p) => raw.query(rewrite(sql), p), async connect() {
        const c = await raw.connect(); return {query: (sql, p) => c.query(rewrite(sql), p), release: () => c.release()};
    }};
    await raw.query('create schema ' + schema);
    try {
        for (const table of ['daily_reset_state', 'auth_user', 'action_log', 'raid_boss_state', 'game_character']) {
            await raw.query('create table ' + schema + '.' + table + ' (like public.' + table + ' including all)');
        }
        await pool.query('insert into public.daily_reset_state(singleton) values(true)');
        const actor = (await pool.query("insert into public.auth_user(role) values('ADMIN') returning id")).rows[0].id;
        await pool.query("insert into public.game_character(name,hunter_grade,atk,def,agi) values('보존 대상','B',12,12,12)");
        const characters = (await pool.query('select to_jsonb(c) data from public.game_character c order by id')).rows;
        const repo = createAdminRaidRepository(pool, {random: () => 0.5});
        await repo.setupAdminRaid(actor, {maxHp: 1000, def: 10, requestKey: randomUUID()});
        const input = bossInput(); input.participants[0].response = 'DEFEND';
        const calculated = await repo.previewAdminBossAttack(actor, {...input, requestKey: randomUUID()});
        assert.equal((await repo.getAdminRaid()).boss.currentHp, 1000);
        const apply = () => repo.applyAdminBossAttack(actor, {calculationKey: calculated.preview.calculationKey, requestKey: randomUUID()});
        const result = await Promise.allSettled([apply(), apply()]);
        assert.equal(result.filter(row => row.status === 'fulfilled').length, 1);
        assert.equal(result.find(row => row.status === 'rejected').reason.code, 'RAID_STATE_CHANGED');
        assert.equal((await repo.getAdminRaid()).boss.currentHp, 1000 - calculated.preview.totalCounterDamage);
        assert.deepEqual((await pool.query('select to_jsonb(c) data from public.game_character c order by id')).rows, characters);
        const stale = await repo.previewAdminBossAttack(actor, {...input, requestKey: randomUUID()});
        await repo.setupAdminRaid(actor, {maxHp: 2000, def: 20, requestKey: randomUUID()});
        await assert.rejects(repo.applyAdminBossAttack(actor, {calculationKey: stale.preview.calculationKey, requestKey: randomUUID()}), e => e.code === 'RAID_STATE_CHANGED');
    } finally {
        await raw.query('drop schema ' + schema + ' cascade');
        await raw.end();
    }
});
