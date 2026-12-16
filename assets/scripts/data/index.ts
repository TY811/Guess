import { Q, Question } from './types';
import { IDIOMS } from './idioms';
import { WORDS } from './words';
import { BRAIN } from './brain';

/** 关卡总数、每关题数 */
export const LEVELS = 30;
export const PER_LEVEL = 10;
/** 脑筋急转弯每轮题数 */
export const BRAIN_PER_ROUND = 10;

/* ---------------- 内部工具 ---------------- */

function toQuestion(q: Q, kind: 'idiom' | 'word' | 'brain'): Question {
    return {
        id: kind + ':' + q.a,
        a: q.a,
        c: q.c || '',
        lv: Math.max(1, Math.min(5, q.lv)),
        m: q.m || '',
        i: q.i || [],
        kind,
    };
}

/** 可复现的伪随机：同样的 seed 得到同样的抽题结果，便于复现问题 */
function makeRng(seed: number): () => number {
    let s = seed >>> 0 || 1;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
}

/* ---------------- 题库汇总 ---------------- */

const FILL: Question[] = IDIOMS.map((q) => toQuestion(q, 'idiom'))
    .concat(WORDS.map((q) => toQuestion(q, 'word')));
const BRAIN_POOL: Question[] = BRAIN.map((q) => toQuestion(q, 'brain'));

/** 干扰字池：所有答案里出现过的字，用来给填字题凑字块 */
const CHAR_POOL: string[] = (() => {
    const set: Record<string, number> = {};
    FILL.forEach((q) => {
        q.a.split('').forEach((ch) => { set[ch] = (set[ch] || 0) + 1; });
    });
    return Object.keys(set);
})();

function byLv(list: Question[], lv: number): Question[] {
    return list.filter((q) => q.lv === lv);
}

/* ---------------- 填字题：字块 ---------------- */

function buildChars(answer: string, rnd: () => number): string[] {
    const chars = answer.split('');
    const target = answer.length <= 4 ? 8 : Math.min(10, answer.length + 4);
    const need = Math.max(0, target - chars.length);
    const used: Record<string, number> = {};
    chars.forEach((c) => { used[c] = (used[c] || 0) + 1; });
    const pool = shuffle(CHAR_POOL.filter((c) => !used[c]), rnd);
    for (let i = 0; i < need && i < pool.length; i++) chars.push(pool[i]);
    return shuffle(chars, rnd);
}

/* ---------------- 抽题 ---------------- */

/**
 * 生成某一关的 10 道题：
 * 关卡越高，题目难度带越高；同一关内按难度升序排列，做到「一步比一步难」。
 */
export function makeLevel(level: number, seed: number): Question[] {
    const rnd = makeRng(seed * 7919 + level * 104729);
    const band = Math.max(1, Math.min(5, 1 + Math.floor((level - 1) / (LEVELS / 5))));
    const easy = Math.max(1, band - 1);
    const hard = Math.min(5, band + 1);

    const plan: number[] = [];
    for (let i = 0; i < 3; i++) plan.push(easy);
    for (let i = 0; i < 5; i++) plan.push(band);
    for (let i = 0; i < 2; i++) plan.push(hard);

    const picked: Question[] = [];
    const used: Record<string, boolean> = {};

    plan.forEach((lv) => {
        let cand = shuffle(byLv(FILL, lv).filter((q) => !used[q.id]), rnd);
        // 该难度不够用时，向相邻难度借
        if (!cand.length) {
            for (let d = 1; d <= 4 && !cand.length; d++) {
                const l1 = Math.max(1, lv - d);
                const l2 = Math.min(5, lv + d);
                cand = shuffle(byLv(FILL, l1).concat(byLv(FILL, l2)).filter((q) => !used[q.id]), rnd);
            }
        }
        if (!cand.length) cand = shuffle(FILL.filter((q) => !used[q.id]), rnd);
        const q = cand[0];
        if (!q) return;
        used[q.id] = true;
        picked.push(q);
    });

    // 关内按难度升序（同难度保持随机次序）
    const order = picked.map((q, i) => ({ q, i }));
    order.sort((x, y) => (x.q.lv - y.q.lv) || (x.i - y.i));

    return order.map(({ q }) => {
        const copy: Question = {
            id: q.id, a: q.a, c: q.c, lv: q.lv, m: q.m, i: q.i, kind: q.kind,
            chars: buildChars(q.a, rnd),
        };
        return copy;
    });
}

/** 生成一轮脑筋急转弯：题目难度由低到高，选项三选一 */
export function makeBrainRound(seed: number): Question[] {
    const rnd = makeRng(seed * 31337 + 977);
    const pool = shuffle(BRAIN_POOL, rnd).slice(0, BRAIN_PER_ROUND);
    pool.sort((x, y) => x.lv - y.lv);

    return pool.map((q) => {
        const want = 2;
        const all = BRAIN_POOL.filter((o) => o.a !== q.a);
        // 优先挑长度接近的答案，避免一眼看出长短差别
        const near = shuffle(all.filter((o) => Math.abs(o.a.length - q.a.length) <= 2), rnd);
        const far = shuffle(all.filter((o) => Math.abs(o.a.length - q.a.length) > 2), rnd);
        const opts = shuffle([q.a].concat(near.slice(0, want).map((o) => o.a),
            far.slice(0, Math.max(0, want - near.length)).map((o) => o.a)), rnd);
        return {
            id: q.id, a: q.a, c: q.c, lv: q.lv, m: q.m, i: q.i, kind: q.kind,
            opts,
        } as Question;
    });
}

/** 运行时要预载的全部图片键（封面 + 所有题目引用到的插画），新增题目会自动纳入 */
export const ALL_IMAGES: string[] = (() => {
    const set: Record<string, boolean> = { cover: true };
    FILL.concat(BRAIN_POOL).forEach((q) => q.i.forEach((k) => { set[k] = true; }));
    return Object.keys(set);
})();

/** 题库统计，供界面显示 */
export const STATS = {
    fill: FILL.length,
    brain: BRAIN_POOL.length,
    total: FILL.length + BRAIN_POOL.length,
    byLv: [1, 2, 3, 4, 5].map((lv) => FILL.filter((q) => q.lv === lv).length),
};
