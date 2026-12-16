import { sys } from 'cc';

/**
 * 本地存档
 * ------------------------------------------------------------
 * 微信/抖音小游戏里 sys.localStorage 会由适配层映射到 wx.setStorageSync / tt.setStorageSync，
 * 所以这里只写一处即可三端通用。
 */
const KEY = 'cnybz_save_v2';

export interface Save {
    /** 关卡下标（1 起）→ 星级与最高分 */
    levels: Record<string, { s: number; b: number }>;
    /** 脑筋急转弯最高分 */
    brainBest: number;
}

const EMPTY: Save = { levels: {}, brainBest: 0 };

export function load(): Save {
    try {
        const raw = sys.localStorage.getItem(KEY);
        if (!raw) return { levels: {}, brainBest: 0 };
        const data = JSON.parse(raw) as Save;
        return { levels: data.levels || {}, brainBest: data.brainBest || 0 };
    } catch (e) {
        return { levels: {}, brainBest: 0 };
    }
}

export function save(data: Save): void {
    try {
        sys.localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) {
        // 存档失败不影响游戏
    }
}

export function levelStars(s: Save, level: number): number {
    const r = s.levels[String(level)];
    return r ? r.s : 0;
}

export function levelBest(s: Save, level: number): number {
    const r = s.levels[String(level)];
    return r ? r.b : 0;
}

/** 关卡是否解锁：第 1 关永远开放，之后需要上一关至少 1 星 */
export function isUnlocked(s: Save, level: number): boolean {
    if (level <= 1) return true;
    return levelStars(s, level - 1) > 0;
}

export function totalStars(s: Save): number {
    let n = 0;
    for (const k in s.levels) n += s.levels[k].s || 0;
    return n;
}

export function clearedCount(s: Save): number {
    let n = 0;
    for (const k in s.levels) if ((s.levels[k].s || 0) > 0) n++;
    return n;
}

/** 写入一关成绩，只保留更好的星级与更高的分数 */
export function recordLevel(s: Save, level: number, stars: number, score: number): void {
    const key = String(level);
    const old = s.levels[key];
    s.levels[key] = {
        s: Math.max(old ? old.s : 0, stars),
        b: Math.max(old ? old.b : 0, score),
    };
}

export function clearAll(): Save {
    const e: Save = { levels: {}, brainBest: 0 };
    save(e);
    return e;
}

export { EMPTY };
