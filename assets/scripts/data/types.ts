/**
 * 题库通用类型
 *
 * 加题只需要在 idioms.ts / words.ts / brain.ts 里按下面格式加一行即可，
 * 详细说明见 docs/题库说明.md
 */
export interface Q {
    /** 答案，3~6 个字（脑筋急转弯可以更长，用选择题作答） */
    a: string;
    /** 谜面 / 题目。图片题可省略 */
    c?: string;
    /** 难度：1 最易 ~ 5 最难 */
    lv: number;
    /** 释义 / 笑点，可省略 */
    m?: string;
    /** 图片键名（对应 assets/resources/img/<key>.jpg），仅成语图片题使用 */
    i?: string[];
}

export type Kind = 'idiom' | 'word' | 'brain';

export interface Question {
    id: string;
    a: string;
    c: string;
    lv: number;
    m: string;
    i: string[];
    kind: Kind;
    /** 选择题选项（脑筋急转弯用），生成时写入 */
    opts?: string[];
    /** 填字题的字块（含干扰字），生成时写入 */
    chars?: string[];
}
