import {
    _decorator, Component, Node, UITransform, Canvas, Camera, Layers, Color,
    Graphics, Label, Sprite, SpriteFrame, Texture2D, resources, view, tween,
    ResolutionPolicy, AudioSource, AudioClip, UIOpacity,
} from 'cc';

import { LEVELS, PER_LEVEL, BRAIN_PER_ROUND, makeLevel, makeBrainRound, STATS, ALL_IMAGES } from './data/index';
import { Question } from './data/types';
import * as Store from './store';

const { ccclass } = _decorator;

/* ============================================================
 * 常量与绘制工具
 * ============================================================ */
const W = 720;
const H = 1280;

const C = {
    paper: '#FBF2E2',
    paper2: '#F5E6CA',
    card: '#FFFBF2',
    ink: '#2C211B',
    inkSoft: '#5E4A3B',
    muted: '#8B7458',
    red: '#C1503A',
    redDeep: '#9C3B29',
    teal: '#2E6F63',
    tealSoft: '#CFE3DB',
    gold: '#E7A93C',
    line: '#DDC7A5',
};

const LV_NAME = ['入门', '轻松', '进阶', '高手', '烧脑'];
const LV_COLOR = [C.teal, '#3F7D63', '#B98A2E', '#A8603C', '#8A3A3A'];

function hex(s: string, a = 255): Color {
    const c = new Color();
    Color.fromHEX(c, s);
    c.a = a;
    return c;
}

function n(nodeName: string, parent: Node, w = 0, h = 0, ax = 0.5, ay = 0.5): Node {
    const node = new Node(nodeName);
    node.layer = Layers.Enum.UI_2D;
    parent.addChild(node);
    const ut = node.addComponent(UITransform);
    ut.setContentSize(w, h);
    ut.setAnchorPoint(ax, ay);
    return node;
}

function card(parent: Node, w: number, h: number, r: number, fill: Color, stroke?: Color, lw = 3): Node {
    const node = n('card', parent, w, h);
    const g = node.addComponent(Graphics);
    g.fillColor = fill;
    g.roundRect(-w / 2, -h / 2, w, h, r);
    g.fill();
    if (stroke) {
        g.lineWidth = lw;
        g.strokeColor = stroke;
        g.stroke();
    }
    return node;
}

interface TextOpt {
    size?: number;
    color?: string;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    ax?: number;
    ay?: number;
    wrap?: number;
    lineHeight?: number;
}

function text(parent: Node, str: string, x: number, y: number, opt: TextOpt = {}): Label {
    const size = opt.size || 24;
    const node = n('label', parent, 0, 0, opt.ax === undefined ? 0.5 : opt.ax, opt.ay === undefined ? 0.5 : opt.ay);
    node.setPosition(x, y, 0);
    const lb = node.addComponent(Label);
    lb.string = str;
    lb.fontSize = size;
    lb.lineHeight = opt.lineHeight || Math.round(size * 1.3);
    lb.color = hex(opt.color || C.ink);
    lb.horizontalAlign = opt.align === 'left'
        ? Label.HorizontalAlign.LEFT
        : opt.align === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.CENTER;
    lb.verticalAlign = Label.VerticalAlign.CENTER;
    lb.overflow = Label.Overflow.NONE;
    if (opt.wrap) {
        lb.overflow = Label.Overflow.RESIZE_HEIGHT;
        lb.enableWrapText = true;
        const ut = node.getComponent(UITransform)!;
        ut.setContentSize(opt.wrap, 10);
    }
    if (opt.bold) (lb as any).isBold = true;
    return lb;
}

function anim(dur: number, fn: (t: number) => void, easing = 'sineOut', done?: () => void): void {
    const o = { t: 0 };
    tween(o)
        .to(dur, { t: 1 }, { easing, onUpdate: () => fn(o.t) })
        .call(() => { if (done) done(); })
        .start();
}

/** 估算一段文字在给定宽度下的行数，用于弹窗自适应高度 */
function lines(str: string, perLine: number): number {
    return Math.max(1, Math.ceil((str || '').length / perLine));
}

/* ============================================================
 * 主组件
 * ============================================================ */
@ccclass('GuessGame')
export class GuessGame extends Component {

    private canvasNode: Node = null!;
    private root: Node = null!;
    private screenLayer: Node = null!;
    private modalLayer: Node = null!;
    private fxLayer: Node = null!;

    private sfc: Record<string, SpriteFrame> = {};
    private clips: Record<string, AudioClip> = {};
    private audio: AudioSource = null!;

    private save: Store.Save = { levels: {}, brainBest: 0 };

    // 对局状态
    private mode: 'level' | 'brain' = 'level';
    private level = 1;
    private index = 0;
    private questions: Question[] = [];
    private score = 0;
    private combo = 0;
    private bestCombo = 0;
    private peeks = 3;
    private reveals = 1;
    private results: { a: string; ok: boolean; stars: number; gained: number }[] = [];

    private cur: Question = null!;
    private slots: string[] = [];
    private locked: boolean[] = [];
    private tiles: { ch: string; used: boolean }[] = [];
    private attempts = 3;
    private peekUsed = 0;
    private timeLeft = 0;
    private timeMax = 70;
    private playing = false;
    private answered = false;
    private muted = false;
    private timerTier = -1;

    private ui: any = {};

    /* ---------------- 生命周期 ---------------- */
    onLoad(): void {
        view.setDesignResolutionSize(W, H, ResolutionPolicy.SHOW_ALL);
        this.save = Store.load();
        this.buildCanvas();
        this.loadAssets(() => {
            if (this.screenLayer) this.showHome();
        });
        text(this.screenLayer, '正在准备题库…', 0, 0, { size: 26, color: C.muted });
    }

    update(dt: number): void {
        if (!this.playing || this.answered) return;
        this.timeLeft = Math.max(0, this.timeLeft - dt);
        this.paintTimer();
        if (this.timeLeft <= 0) this.fail('时间到，脑子没跟上手');
    }

    /* ---------------- 画布 ---------------- */
    private buildCanvas(): void {
        const scene = this.node.scene;
        this.canvasNode = new Node('Canvas');
        this.canvasNode.layer = Layers.Enum.UI_2D;
        scene.addChild(this.canvasNode);
        this.canvasNode.addComponent(UITransform).setContentSize(W, H);

        const camNode = new Node('UICamera');
        camNode.layer = Layers.Enum.UI_2D;
        this.canvasNode.addChild(camNode);
        camNode.setPosition(0, 0, 1000);
        const cam = camNode.addComponent(Camera);
        cam.projection = Camera.ProjectionType.ORTHO;
        cam.orthoHeight = H / 2;
        cam.near = 1;
        cam.far = 2000;
        cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
        cam.clearColor = hex(C.paper);
        cam.visibility = Layers.Enum.UI_2D;

        const canvas = this.canvasNode.addComponent(Canvas);
        canvas.cameraComponent = cam;
        canvas.alignCanvasWithScreen = true;

        this.root = n('Root', this.canvasNode, W, H);
        this.screenLayer = n('Screen', this.root, W, H);
        this.modalLayer = n('Modal', this.root, W, H);
        this.fxLayer = n('Fx', this.root, W, H);

        this.audio = this.node.addComponent(AudioSource);

        const bg = n('Bg', this.root, W, H);
        bg.setSiblingIndex(0);
        const g = bg.addComponent(Graphics);
        g.fillColor = hex(C.paper);
        g.rect(-W, -H * 1.4, W * 2, H * 2.8);
        g.fill();
        g.fillColor = hex(C.paper2, 110);
        g.circle(240, 520, 190);
        g.fill();
        g.fillColor = hex(C.gold, 40);
        g.circle(-280, -420, 230);
        g.fill();

        this.fitScreen();
    }

    private fitScreen(): void {
        const vs = view.getVisibleSize();
        const s = Math.min(1, vs.width / W, vs.height / H);
        this.root.setScale(s, s, 1);
    }

    /* ---------------- 资源 ---------------- */
    private loadAssets(done: () => void): void {
        const imgs = ALL_IMAGES;
        const auds = ['click', 'place', 'correct', 'wrong'];
        let pending = imgs.length + auds.length;

        imgs.forEach((key) => {
            resources.load('img/' + key + '/texture', Texture2D, (err, tex) => {
                if (!err && tex) {
                    const sf = new SpriteFrame();
                    sf.texture = tex;
                    this.sfc[key] = sf;
                }
                if (--pending === 0) done();
            });
        });
        auds.forEach((key) => {
            resources.load('audio/' + key, AudioClip, (err, clip) => {
                if (!err && clip) this.clips[key] = clip;
                if (--pending === 0) done();
            });
        });
    }

    private play(name: string, vol = 0.6): void {
        if (this.muted) return;
        const clip = this.clips[name];
        if (clip && this.audio) this.audio.playOneShot(clip, vol);
    }

    private sprite(parent: Node, key: string, w: number, h: number): Node {
        const node = n('pic_' + key, parent, w, h);
        const sp = node.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.spriteFrame = this.sfc[key] || null;
        node.getComponent(UITransform)!.setContentSize(w, h);
        return node;
    }

    private clearScreen(): void {
        this.screenLayer.destroyAllChildren();
        this.ui = {};
    }

    private closeModal(): void {
        this.modalLayer.destroyAllChildren();
    }

    /* ---------------- 通用控件 ---------------- */
    private bigButton(parent: Node, label: string, x: number, y: number, w: number, h: number,
        color: string, cb: () => void, light = false, size = 34): Node {
        const node = card(parent, w, h, 20, hex(color), light ? hex(C.line) : hex(C.ink), light ? 2 : 4);
        node.setPosition(x, y, 0);
        text(node, label, 0, 2, { size, color: light ? C.red : '#FFF7EC', bold: true });
        node.on(Node.EventType.TOUCH_START, () => { node.setScale(0.97, 0.97, 1); }, this);
        node.on(Node.EventType.TOUCH_CANCEL, () => { node.setScale(1, 1, 1); }, this);
        node.on(Node.EventType.TOUCH_END, () => { node.setScale(1, 1, 1); cb(); }, this);
        return node;
    }

    private smallButton(parent: Node, label: string, x: number, y: number, w: number, h: number, cb: () => void): Node {
        const node = card(parent, w, h, 16, hex(C.card), hex(C.line), 2);
        node.setPosition(x, y, 0);
        text(node, label, 0, 1, { size: 22, color: C.inkSoft });
        node.on(Node.EventType.TOUCH_END, () => { this.play('click'); cb(); }, this);
        return node;
    }

    private stars(n: number, x: number, y: number, parent: Node, size = 22, color = C.gold): Label {
        return text(parent, n > 0 ? '★'.repeat(n) + '☆'.repeat(Math.max(0, 3 - n)) : '☆☆☆',
            x, y, { size, color: n > 0 ? color : '#CDBCA3' });
    }

    /* ============================================================
     * 首页
     * ============================================================ */
    private showHome(): void {
        this.playing = false;
        this.clearScreen();
        this.closeModal();
        const L = this.screenLayer;

        text(L, '题库 ' + STATS.total + ' 道 · 共 ' + LEVELS + ' 关', 0, 596, { size: 22, color: C.muted, bold: true });

        text(L, '猜你', -40, 512, { size: 74, color: C.ink, align: 'right', ax: 1, bold: true });
        text(L, '猜不着', -30, 512, { size: 74, color: C.red, align: 'left', ax: 0, bold: true });
        text(L, '图的、字的、急转弯的，答案都得你自己想', 0, 452, { size: 21, color: C.inkSoft });

        const coverCard = card(L, 380, 380, 26, hex(C.card), hex(C.ink), 4);
        coverCard.setPosition(0, 215, 0);
        this.sprite(coverCard, 'cover', 356, 356);

        this.bigButton(L, '开始闯关', 0, -80, 560, 104, C.red, () => {
            this.play('click');
            this.showLevelSelect();
        });

        this.bigButton(L, '脑筋急转弯 · 随机 10 题', 0, -196, 560, 96, C.card, () => {
            this.play('click');
            this.startBrain();
        }, true, 30);

        const stars = Store.totalStars(this.save);
        text(L, '已通 ' + Store.clearedCount(this.save) + ' / ' + LEVELS + ' 关 · 星星 ' + stars + ' / ' + (LEVELS * 3),
            0, -282, { size: 21, color: C.muted });

        const howto = text(L, '怎么玩', 0, -346, { size: 22, color: C.inkSoft });
        howto.node.on(Node.EventType.TOUCH_END, () => { this.play('click'); this.showHowto(); }, this);
    }

    /* ============================================================
     * 选关
     * ============================================================ */
    private showLevelSelect(): void {
        this.playing = false;
        this.clearScreen();
        this.closeModal();
        const L = this.screenLayer;

        this.smallButton(L, '返回', -300, 600, 96, 52, () => this.showHome());
        text(L, '选择关卡', 0, 600, { size: 34, color: C.ink, bold: true });
        text(L, '★ ' + Store.totalStars(this.save) + ' / ' + (LEVELS * 3), 300, 600,
            { size: 22, color: C.muted, align: 'right', ax: 1 });

        const cols = 5;
        const cw = 118;
        const stepX = 126;
        const stepY = 124;
        const top = 470;
        for (let i = 1; i <= LEVELS; i++) {
            const col = (i - 1) % cols;
            const row = Math.floor((i - 1) / cols);
            const x = (col - (cols - 1) / 2) * stepX;
            const y = top - row * stepY;
            const unlocked = Store.isUnlocked(this.save, i);
            const st = Store.levelStars(this.save, i);

            const cell = card(L, cw, 108, 18,
                hex(unlocked ? (st > 0 ? C.card : C.paper2) : '#EFE3D0'),
                hex(unlocked ? (st > 0 ? C.ink : C.line) : '#DFD2BC'),
                st > 0 ? 3 : 2);
            cell.setPosition(x, y, 0);

            text(cell, String(i), 0, 10, { size: 34, color: unlocked ? C.ink : '#B9A88F', bold: true });

            if (unlocked) {
                this.stars(st, 0, -26, cell, 17);
            } else {
                const g = cell.getComponent(Graphics)!;
                // 小锁：锁身 + 锁环
                g.fillColor = hex('#BCAA90');
                g.roundRect(-15, -42, 30, 24, 5);
                g.fill();
                g.lineWidth = 4;
                g.strokeColor = hex('#BCAA90');
                g.circle(0, -16, 10);
                g.stroke();
            }

            if (unlocked) {
                cell.on(Node.EventType.TOUCH_END, () => {
                    this.play('click');
                    this.startLevel(i);
                }, this);
            }
        }

        text(L, '满 1 星即可解锁下一关', 0, -300, { size: 20, color: C.muted });
        this.bigButton(L, '急转弯版块', 0, -378, 420, 76, C.teal, () => {
            this.play('click');
            this.startBrain();
        }, false, 28);
    }

    /* ============================================================
     * 开始一局
     * ============================================================ */
    private startLevel(level: number): void {
        this.mode = 'level';
        this.level = level;
        this.questions = makeLevel(level, Math.floor(Math.random() * 100000) + 1);
        this.beginRun();
    }

    private startBrain(): void {
        this.mode = 'brain';
        this.questions = makeBrainRound(Math.floor(Math.random() * 100000) + 1);
        this.beginRun();
    }

    private beginRun(): void {
        this.index = 0;
        this.score = 0;
        this.combo = 0;
        this.bestCombo = 0;
        this.peeks = 3;
        this.reveals = 1;
        this.results = [];
        this.clearScreen();
        this.closeModal();
        this.buildPlayScreen();
        this.loadQuestion(0);
    }

    /* ============================================================
     * 答题界面骨架
     * ============================================================ */
    private buildPlayScreen(): void {
        const L = this.screenLayer;
        const brain = this.mode === 'brain';
        const total = this.questions.length;

        this.smallButton(L, '退出', -300, 612, 92, 50, () => this.showLevelSelect());

        this.ui.titleLabel = text(L, '', -196, 612, { size: 26, color: C.inkSoft, ax: 0, bold: true });
        this.ui.subLabel = text(L, '', -196, 578, { size: 20, color: C.muted, ax: 0 });

        this.ui.scoreLabel = text(L, '0', 210, 612, { size: 38, color: C.ink, align: 'right', ax: 1, bold: true });
        text(L, '分', 222, 606, { size: 20, color: C.muted, ax: 0 });

        const snd = card(L, 54, 54, 14, hex(C.card, 0), hex(C.line), 2);
        snd.setPosition(296, 612, 0);
        const sndLb = text(snd, '♪', 0, 2, { size: 26, color: C.teal });
        snd.on(Node.EventType.TOUCH_END, () => {
            this.muted = !this.muted;
            sndLb.color = hex(this.muted ? C.muted : C.teal);
            if (!this.muted) this.play('click');
        }, this);

        // 进度点
        this.ui.dots = [];
        const step = total > 10 ? 30 : 42;
        const startX = -((total - 1) * step) / 2;
        for (let i = 0; i < total; i++) {
            const dot = n('dot', L, 32, 8);
            dot.setPosition(startX + i * step, 548, 0);
            this.ui.dots.push({ node: dot, g: dot.addComponent(Graphics) });
        }

        // 计时条
        card(L, 640, 10, 5, hex(C.ink, 22)).setPosition(0, 522, 0);
        const fill = n('timerFill', L, 640, 8, 0, 0.5);
        fill.setPosition(-320, 522, 0);
        this.ui.timerFill = fill;
        this.ui.timerG = fill.addComponent(Graphics);

        // 主卡片
        const stage = card(L, 660, 1010, 28, hex(C.card), hex(C.ink), 4);
        stage.setPosition(0, -8, 0);
        this.ui.stage = stage;

        // 内容层（每题重建）
        this.ui.clueLayer = n('clue', stage, 600, 520);
        this.ui.clueLayer.setPosition(0, 232, 0);
        this.ui.slotLayer = n('slots', stage, 640, 120);
        this.ui.slotLayer.setPosition(0, -12, 0);
        this.ui.tileLayer = n('tiles', stage, 640, 250);
        this.ui.tileLayer.setPosition(0, -230, 0);
        this.ui.choiceLayer = n('choices', stage, 600, 320);
        this.ui.choiceLayer.setPosition(0, -20, 0);

        this.ui.attempts = text(stage, '', 0, -104, { size: 21, color: C.muted });

        // 道具
        const peekBtn = this.toolButton(stage, -160, -396, '偷偷瞄一眼',
            brain ? '划掉一个错误选项' : '随机点亮一个字', C.teal, () => this.usePeek());
        this.ui.peekCount = peekBtn.count;
        this.ui.peekBtn = peekBtn.node;
        const revealBtn = this.toolButton(stage, 160, -396, '一口道破',
            brain ? '直接告诉你答案' : '说出答案，不计分', C.red, () => this.useReveal());
        this.ui.revealCount = revealBtn.count;
        this.ui.revealBtn = revealBtn.node;

        this.ui.hint = text(stage, '', 0, -466, { size: 19, color: C.muted });

        this.paintDots();
        this.paintTools();
        this.paintScore();
    }

    private toolButton(parent: Node, x: number, y: number, title: string, desc: string,
        color: string, cb: () => void): { node: Node; count: Label } {
        const node = card(parent, 292, 84, 18, hex(C.paper2), hex(C.ink), 3);
        node.setPosition(x, y, 0);
        node.addComponent(UIOpacity);
        text(node, title, -108, 12, { size: 22, color: C.ink, align: 'left', ax: 0, bold: true });
        text(node, desc, -108, -16, { size: 16, color: C.muted, align: 'left', ax: 0 });
        const chip = card(node, 50, 28, 14, hex(color));
        chip.setPosition(108, 0, 0);
        const count = text(chip, '×3', 0, 0, { size: 17, color: '#FFF7EC', bold: true });
        node.on(Node.EventType.TOUCH_END, cb, this);
        return { node, count };
    }

    /* ============================================================
     * 载入单题
     * ============================================================ */
    private loadQuestion(i: number): void {
        this.index = i;
        this.cur = this.questions[i];
        const q = this.cur;
        const brain = q.kind === 'brain';

        this.answered = false;
        this.playing = true;
        this.peekUsed = 0;
        this.attempts = brain ? 1 : 3;
        this.timerTier = -1;

        this.timeMax = brain ? 30 : 100 - q.lv * 10;
        this.timeLeft = this.timeMax;

        this.slots = new Array(q.a.length).fill('');
        this.locked = new Array(q.a.length).fill(false);
        this.tiles = (q.chars || []).map((ch) => ({ ch, used: false }));

        this.ui.clueLayer.destroyAllChildren();
        this.ui.slotLayer.destroyAllChildren();
        this.ui.tileLayer.destroyAllChildren();
        this.ui.choiceLayer.destroyAllChildren();

        this.ui.titleLabel.string = brain ? '脑筋急转弯' : '第 ' + this.level + ' 关';
        this.ui.subLabel.string = brain
            ? '第 ' + (i + 1) + ' / ' + this.questions.length + ' 题'
            : LV_NAME[q.lv - 1] + ' · ' + (i + 1) + ' / ' + this.questions.length;
        this.ui.subLabel.color = hex(brain ? C.teal : LV_COLOR[q.lv - 1]);
        this.ui.attempts.node.setPosition(0, brain ? -196 : -104, 0);
        const toolY = brain ? -330 : -404;
        this.ui.peekBtn.setPosition(-160, toolY, 0);
        this.ui.revealBtn.setPosition(160, toolY, 0);
        this.ui.hint.node.setPosition(0, toolY - 66, 0);
        this.markedOpts = {};

        if (brain) {
            this.renderBrain(q);
        } else {
            this.renderClue(q);
            this.buildSlots(q.a.length);
            this.buildTiles(q.chars || []);
        }

        this.ui.hint.string = brain
            ? '三选一，选错就没有第二次机会'
            : (q.i.length > 1 ? '两张图拼在一起，才是一个答案' : '点字填答案，填满自动判定');

        this.paintAttempts();
        this.paintDots();
        this.paintTools();
        this.paintTimer();
        this.paintScore();
    }

    /** 图片题或文字谜面 */
    private renderClue(q: Question): void {
        const host = this.ui.clueLayer;
        if (q.i && q.i.length) {
            const frame = card(host, 420, 420, 20, hex(C.paper2), hex(C.ink, 40), 2);
            if (q.i.length > 1) {
                this.sprite(frame, q.i[0], 196, 196).setPosition(0, 100, 0);
                this.sprite(frame, q.i[1], 196, 196).setPosition(0, -100, 0);
            } else {
                this.sprite(frame, q.i[0], 396, 396);
            }
            return;
        }
        // 文字谜面：大字排在一块「题卡」上
        const ls = lines(q.c, 10);
        const h = Math.max(200, 92 + ls * 62);
        const box = card(host, 560, h, 22, hex(C.paper2, 150), hex(C.line), 2);
        text(box, '谜 面', 0, h / 2 - 34, { size: 19, color: C.muted, bold: true });
        text(box, q.c, 0, -12, {
            size: 40, color: C.ink, bold: true, wrap: 470,
            lineHeight: 58, align: 'center', ay: 0.5,
        });
    }

    /** 脑筋急转弯：题目 + 三个选项 */
    private renderBrain(q: Question): void {
        const host = this.ui.clueLayer;
        const ls = lines(q.c, 15);
        const boxH = Math.max(200, 108 + ls * 48);
        const box = card(host, 580, boxH, 22, hex(C.paper2, 150), hex(C.line), 2);
        box.setPosition(0, 68, 0);
        text(box, '题目', 0, boxH / 2 - 32, { size: 19, color: C.muted, bold: true });
        text(box, q.c, 0, -12, {
            size: 31, color: C.ink, bold: true, wrap: 500, lineHeight: 44, align: 'center',
        });

        const layer = this.ui.choiceLayer;
        this.ui.optNodes = [];
        this.ui.optLabels = [];
        const opts = q.opts || [];
        opts.forEach((opt, k) => {
            const btn = card(layer, 546, 88, 18, hex(C.card), hex(C.ink), 3);
            btn.setPosition(0, 134 - k * 104, 0);
            const lb = text(btn, opt, 0, 1, { size: 25, color: C.ink, bold: true, wrap: 480 });
            btn.on(Node.EventType.TOUCH_END, () => this.onOptionTap(k), this);
            this.ui.optNodes.push(btn);
            this.ui.optLabels.push(lb);
        });
    }

    private buildSlots(count: number): void {
        const layer = this.ui.slotLayer;
        const w = Math.min(104, Math.floor(600 / count) - 12);
        const step = w + 14;
        this.ui.slotNodes = [];
        this.ui.slotLabels = [];
        this.ui.slotGs = [];
        for (let i = 0; i < count; i++) {
            const node = n('slot', layer, w, 100);
            node.setPosition((i - (count - 1) / 2) * step, 0, 0);
            const g = node.addComponent(Graphics);
            const lb = text(node, '', 0, 0, { size: Math.min(46, w - 30), color: C.ink, bold: true });
            node.on(Node.EventType.TOUCH_END, () => this.onSlotTap(i), this);
            this.ui.slotNodes.push(node);
            this.ui.slotLabels.push(lb);
            this.ui.slotGs.push(g);
        }
        this.paintSlots();
    }

    private buildTiles(chars: string[]): void {
        const layer = this.ui.tileLayer;
        const total = chars.length;
        const cols = total <= 4 ? 4 : (total <= 8 ? 4 : 5);
        const rows = Math.ceil(total / cols);
        const tw = cols >= 5 ? 108 : 128;
        const th = 86;
        const stepX = tw + 14;
        const stepY = th + 10;
        const topY = ((rows - 1) * stepY) / 2;

        this.ui.tileNodes = [];
        this.ui.tileLabels = [];
        this.ui.tileOp = [];
        for (let i = 0; i < total; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const inRow = row === rows - 1 ? total - row * cols : cols;
            const node = card(layer, tw, th, 16, hex(C.card), hex(C.ink), 4);
            node.setPosition((col - (inRow - 1) / 2) * stepX, topY - row * stepY, 0);
            const lb = text(node, '', 0, 2, { size: 42, color: C.ink, bold: true });
            this.ui.tileNodes.push(node);
            this.ui.tileLabels.push(lb);
            this.ui.tileOp.push(node.addComponent(UIOpacity));
            node.on(Node.EventType.TOUCH_END, () => this.onTileTap(i), this);
        }
        this.paintTiles();
    }

    /* ---------------- 绘制状态 ---------------- */
    private paintDots(): void {
        if (!this.ui.dots) return;
        for (let i = 0; i < this.ui.dots.length; i++) {
            const d = this.ui.dots[i];
            let color = hex(C.ink, 28);
            if (i < this.results.length) color = this.results[i].ok ? hex(C.teal) : hex('#D8A79A');
            else if (i === this.index) color = hex(C.gold);
            d.g.clear();
            d.g.fillColor = color;
            d.g.roundRect(-16, -4, 32, 8, 4);
            d.g.fill();
        }
    }

    private paintSlots(): void {
        if (!this.ui.slotGs) return;
        const w = this.ui.slotNodes[0] ? this.ui.slotNodes[0].getComponent(UITransform)!.width : 100;
        const h = 100;
        for (let i = 0; i < this.ui.slotGs.length; i++) {
            const g = this.ui.slotGs[i] as Graphics;
            g.clear();
            if (this.locked[i]) {
                g.fillColor = hex(C.tealSoft);
                g.roundRect(-w / 2, -h / 2, w, h, 14);
                g.fill();
                g.lineWidth = 3;
                g.strokeColor = hex(C.teal);
                g.stroke();
            } else if (this.slots[i]) {
                g.fillColor = hex('#FFFFFF');
                g.roundRect(-w / 2, -h / 2, w, h, 14);
                g.fill();
                g.lineWidth = 3;
                g.strokeColor = hex(C.ink);
                g.stroke();
            } else {
                g.fillColor = hex(C.paper);
                g.roundRect(-w / 2, -h / 2, w, h, 14);
                g.fill();
                g.lineWidth = 2;
                g.strokeColor = hex(C.line);
                g.stroke();
            }
            this.ui.slotLabels[i].string = this.slots[i];
            this.ui.slotLabels[i].color = hex(this.locked[i] ? C.teal : C.ink);
        }
    }

    private paintTiles(): void {
        if (!this.ui.tileLabels) return;
        for (let i = 0; i < this.ui.tileLabels.length; i++) {
            const t = this.tiles[i];
            if (!t) continue;
            this.ui.tileLabels[i].string = t.ch;
            this.ui.tileOp[i].opacity = t.used ? 70 : 255;
            this.ui.tileLabels[i].color = hex(t.used ? C.muted : C.ink);
        }
    }

    private paintAttempts(): void {
        if (!this.ui.attempts) return;
        const lb = this.ui.attempts as Label;
        if (this.mode === 'brain') {
            lb.string = '选错即结束本题，想清楚再点';
            lb.color = hex(C.muted);
            return;
        }
        lb.string = this.attempts <= 1 ? '最后一次机会，顺序也要对哦' : '还有 ' + this.attempts + ' 次机会';
        lb.color = hex(this.attempts <= 1 ? C.red : C.muted);
    }

    private paintTools(): void {
        if (this.ui.peekCount) (this.ui.peekCount as Label).string = '×' + this.peeks;
        if (this.ui.revealCount) (this.ui.revealCount as Label).string = '×' + this.reveals;
        if (this.ui.peekBtn) this.ui.peekBtn.getComponent(UIOpacity)!.opacity = this.peeks > 0 ? 255 : 110;
        if (this.ui.revealBtn) this.ui.revealBtn.getComponent(UIOpacity)!.opacity = this.reveals > 0 ? 255 : 110;
    }

    private paintScore(): void {
        if (this.ui.scoreLabel) (this.ui.scoreLabel as Label).string = String(this.score);
    }

    private paintTimer(): void {
        if (!this.ui || !this.ui.timerFill || !this.ui.timerG) return;
        const pct = Math.max(0, Math.min(1, this.timeLeft / this.timeMax));
        this.ui.timerFill.setScale(Math.max(0.001, pct), 1, 1);
        const tier = pct > 0.34 ? 0 : pct > 0.15 ? 1 : 2;
        if (tier !== this.timerTier) {
            this.timerTier = tier;
            const g = this.ui.timerG as Graphics;
            g.clear();
            g.fillColor = hex(tier === 0 ? C.teal : tier === 1 ? C.gold : C.red);
            g.roundRect(0, -4, 640, 8, 4);
            g.fill();
        }
    }

    /* ============================================================
     * 交互
     * ============================================================ */
    private onSlotTap(i: number): void {
        if (!this.playing || this.answered) return;
        if (this.locked[i] || !this.slots[i]) return;
        const ch = this.slots[i];
        this.slots[i] = '';
        for (const t of this.tiles) {
            if (t.used && t.ch === ch) { t.used = false; break; }
        }
        this.play('click');
        this.paintSlots();
        this.paintTiles();
    }

    private onTileTap(i: number): void {
        if (!this.playing || this.answered) return;
        const t = this.tiles[i];
        if (!t || t.used) return;
        const slot = this.slots.findIndex((s, k) => !s && !this.locked[k]);
        if (slot < 0) return;
        this.slots[slot] = t.ch;
        t.used = true;
        this.play('place');
        this.paintSlots();
        this.paintTiles();
        if (this.slots.every((s) => !!s)) this.scheduleOnce(() => this.check(), 0.12);
    }

    private onOptionTap(k: number): void {
        if (!this.playing || this.answered) return;
        const opts = this.cur.opts || [];
        const picked = opts[k];
        const nodes = this.ui.optNodes as Node[];
        const labels = this.ui.optLabels as Label[];
        if (!picked) return;

        if (picked === this.cur.a) {
            labels[k].color = hex('#FFF7EC');
            const g = nodes[k].getComponent(Graphics)!;
            g.clear();
            g.fillColor = hex(C.teal);
            g.roundRect(-273, -44, 546, 88, 18);
            g.fill();
            this.win();
            return;
        }

        // 选错：标红，并把正确答案标出来
        labels[k].color = hex('#FFF7EC');
        const g = nodes[k].getComponent(Graphics)!;
        g.clear();
        g.fillColor = hex(C.red);
        g.roundRect(-273, -44, 546, 88, 18);
        g.fill();
        const right = opts.indexOf(this.cur.a);
        if (right >= 0) {
            const g2 = nodes[right].getComponent(Graphics)!;
            g2.clear();
            g2.fillColor = hex(C.tealSoft);
            g2.roundRect(-273, -44, 546, 88, 18);
            g2.fill();
            g2.lineWidth = 3;
            g2.strokeColor = hex(C.teal);
            g2.stroke();
            labels[right].color = hex(C.teal);
        }
        this.fail('选错了，这就告诉你答案', 0.9);
    }

    private check(): void {
        if (this.answered) return;
        if (this.slots.join('') === this.cur.a) {
            this.win();
            return;
        }
        this.attempts--;
        this.play('wrong');
        this.shakeStage();
        if (this.attempts <= 0) {
            this.fail('机会用完，就差那么一点');
            return;
        }
        this.slots = this.slots.map((s, i) => (this.locked[i] ? s : ''));
        for (const t of this.tiles) {
            t.used = this.slots.some((s, i) => this.locked[i] && s === t.ch);
        }
        this.paintSlots();
        this.paintTiles();
        this.paintAttempts();
        this.ui.hint.string = '别急，先把题目再读一遍';
    }

    private shakeStage(): void {
        const root = this.ui.stage as Node;
        const base = root.position.clone();
        anim(0.42, (t) => {
            const k = Math.sin(t * Math.PI * 6) * (1 - t) * 14;
            root.setPosition(base.x + k, base.y, base.z);
        }, 'linear', () => root.setPosition(base));
    }

    /* ============================================================
     * 判定
     * ============================================================ */
    private win(): void {
        if (this.answered) return;
        this.answered = true;
        this.playing = false;
        this.play('correct', 0.8);
        this.confetti();

        const secs = Math.round(this.timeLeft);
        const comboBefore = this.combo;
        const brain = this.mode === 'brain';
        let gained = brain
            ? 120 + secs * 3 + comboBefore * 20 - this.peekUsed * 30
            : 100 + secs * 2 + comboBefore * 25 - this.peekUsed * 35;
        gained = Math.max(20, gained);

        const stars = brain
            ? (this.peekUsed === 0 ? 3 : 2)
            : ((this.peekUsed === 0 && this.attempts === 3) ? 3
                : (this.peekUsed <= 1 && this.attempts >= 2 ? 2 : 1));

        this.score += gained;
        this.combo = comboBefore + 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        this.results.push({ a: this.cur.a, ok: true, stars, gained });

        let supply = '';
        const r = Math.random();
        if (r < 0.28 && this.peeks < 5) { this.peeks++; supply = '答对补给：偷偷瞄一眼 +1'; }
        else if (r > 0.9 && this.reveals < 2) { this.reveals++; supply = '答对补给：一口道破 +1'; }

        this.paintScore();
        this.paintTools();
        this.paintDots();

        this.showModal({
            kicker: '猜中了',
            bad: false,
            stars,
            reward: '+' + gained + ' 分',
            combo: this.combo >= 2 ? '连击 ×' + this.combo : '',
            supply,
            button: this.index + 1 >= this.questions.length
                ? (this.mode === 'brain' ? '看看成绩' : '结算本关')
                : '下一题',
        });
    }

    private fail(reason: string, delay = 0.55): void {
        if (this.answered) return;
        this.answered = true;
        this.playing = false;
        this.play('wrong');
        this.combo = 0;
        this.results.push({ a: this.cur.a, ok: false, stars: 0, gained: 0 });
        this.paintDots();

        this.scheduleOnce(() => {
            this.showModal({
                kicker: reason,
                bad: true,
                stars: 0,
                button: this.index + 1 >= this.questions.length
                    ? (this.mode === 'brain' ? '看看成绩' : '结算本关')
                    : '下一题',
            });
        }, delay);
    }

    /* ---------------- 道具 ---------------- */
    private usePeek(): void {
        if (!this.playing || this.answered || this.peeks <= 0) return;

        if (this.mode === 'brain') {
            const opts = this.cur.opts || [];
            const nodes = this.ui.optNodes as Node[];
            const labels = this.ui.optLabels as Label[];
            let idx = -1;
            for (let k = 0; k < opts.length; k++) {
                if (opts[k] !== this.cur.a && !this.markedOpts[k]) { idx = k; break; }
            }
            if (idx < 0) { this.ui.hint.string = '已经没有可以划掉的选项了'; return; }
            this.markedOpts[idx] = true;
            labels[idx].string = opts[idx] + '（排除）';
            labels[idx].color = hex(C.muted);
            nodes[idx].getComponent(UIOpacity)!.opacity = 120;
            this.peeks--;
            this.peekUsed++;
            this.play('place');
            this.paintTools();
            this.ui.hint.string = '划掉了一个错误答案';
            return;
        }

        const cand = this.slots.map((s, i) => i).filter((i) => !this.locked[i]);
        if (!cand.length) {
            this.ui.hint.string = '每个字都亮着了，直接排顺序吧';
            return;
        }
        const pick = cand[Math.floor(Math.random() * cand.length)];
        const ch = this.cur.a[pick];
        this.peeks--;
        this.peekUsed++;
        this.slots[pick] = ch;
        this.locked[pick] = true;
        this.slots = this.slots.map((s, i) => (this.locked[i] ? s : (s === ch ? '' : s)));
        for (const t of this.tiles) {
            t.used = this.slots.some((s, i) => this.locked[i] && s === t.ch);
        }
        this.play('place');
        this.paintSlots();
        this.paintTiles();
        this.paintTools();
        this.ui.hint.string = '第 ' + (pick + 1) + ' 个字已经亮出来了';
        if (this.slots.every((s) => !!s)) this.scheduleOnce(() => this.check(), 0.15);
    }

    private markedOpts: Record<number, boolean> = {};

    private useReveal(): void {
        if (!this.playing || this.answered || this.reveals <= 0) return;
        this.reveals--;
        this.answered = true;
        this.playing = false;
        this.play('place');
        this.combo = 0;
        this.results.push({ a: this.cur.a, ok: false, stars: 0, gained: 0 });
        this.paintDots();
        this.paintTools();
        this.showModal({
            kicker: '一口道破 · 本题不计分',
            bad: true,
            stars: 0,
            button: this.index + 1 >= this.questions.length
                ? (this.mode === 'brain' ? '看看成绩' : '结算本关')
                : '记住了，下一题',
        });
    }

    /* ============================================================
     * 弹窗
     * ============================================================ */
    private showModal(o: any): void {
        this.closeModal();
        const layer = this.modalLayer;
        const answer: string = this.cur.a;
        const meaning = this.cur.m || (this.mode === 'brain' ? '想通那一刻，人就笑了。' : '答案就是这个，记牢它。');

        const dim = n('dim', layer, W * 2, H * 2);
        const dg = dim.addComponent(Graphics);
        dg.fillColor = hex('#2C211B', 170);
        dg.rect(-W, -H, W * 2, H * 2);
        dg.fill();
        dim.on(Node.EventType.TOUCH_START, () => { }, this);
        dim.on(Node.EventType.TOUCH_END, () => { }, this);

        const chips = answer.length <= 6;
        const hasReward = !!o.reward;
        const mLines = lines(meaning, 20);
        const aLines = chips ? 1 : lines(answer, 16);

        const KICKER = 54;
        const ANS_TOP = 96;
        const ansH = chips ? 118 : 24 + aLines * 42;
        let d = ANS_TOP + ansH;
        const meaningD = d + 28;
        d = meaningD + mLines * 36;

        let chipD = 0, comboD = 0, supplyD = 0;
        if (hasReward) { chipD = d + 26; d = chipD + 76; }
        if (o.combo) { comboD = d + 18; d = comboD + 26; }
        if (o.supply) { supplyD = d + 12; d = supplyD + 26; }

        const btnD = d + 74;
        const cardH = Math.min(920, Math.max(460, btnD + 92));
        const top = cardH / 2;
        const Y = (v: number) => top - v;

        const wrap = card(layer, 620, cardH, 30, hex(C.card), hex(C.ink), 5);
        wrap.setPosition(0, 10, 0);
        text(wrap, o.kicker, 0, Y(KICKER), { size: 23, color: o.bad ? C.red : C.teal, bold: true });

        if (chips) {
            const len = answer.length;
            const cw = Math.min(96, Math.floor(560 / len) - 12);
            const step = cw + 12;
            answer.split('').forEach((ch, i) => {
                const box = card(wrap, cw, 112, 16,
                    hex(o.bad ? '#F6DFD6' : C.tealSoft),
                    hex(o.bad ? C.redDeep : C.ink), 3);
                box.setPosition((i - (len - 1) / 2) * step, Y(ANS_TOP + 56), 0);
                text(box, ch, 0, 2, { size: Math.min(44, cw - 34), color: o.bad ? C.redDeep : C.ink, bold: true });
            });
        } else {
            const boxH = 24 + aLines * 42;
            const box = card(wrap, 540, boxH, 18, hex(o.bad ? '#F6DFD6' : C.tealSoft),
                hex(o.bad ? C.redDeep : C.ink), 3);
            box.setPosition(0, Y(ANS_TOP + boxH / 2), 0);
            text(box, answer, 0, 0, { size: 28, color: o.bad ? C.redDeep : C.ink, bold: true, wrap: 490 });
        }

        text(wrap, meaning, -260, Y(meaningD), {
            size: 22, color: C.inkSoft, align: 'left', wrap: 520, lineHeight: 34, ay: 1, ax: 0,
        });

        if (hasReward) {
            const chip = card(wrap, 420, 66, 20, hex(C.gold, 40));
            chip.setPosition(0, Y(chipD + 33), 0);
            text(chip, o.stars === 3 ? '★★★' : o.stars === 2 ? '★★☆' : '★☆☆', -96, 0, { size: 24, color: C.gold });
            text(chip, o.reward, 60, 0, { size: 24, color: '#8A5B14', bold: true });
            if (o.combo) text(wrap, o.combo, 0, Y(comboD), { size: 21, color: C.red, bold: true });
            if (o.supply) text(wrap, o.supply, 0, Y(supplyD), { size: 19, color: C.teal });
        }

        this.bigButton(wrap, o.button, 0, Y(btnD), 520, 90, C.red, () => {
            this.play('click');
            this.closeModal();
            this.nextQuestion();
        });
    }

    private showHowto(): void {
        this.closeModal();
        const layer = this.modalLayer;
        const dim = n('dim', layer, W * 2, H * 2);
        const dg = dim.addComponent(Graphics);
        dg.fillColor = hex('#2C211B', 170);
        dg.rect(-W, -H, W * 2, H * 2);
        dg.fill();
        dim.on(Node.EventType.TOUCH_START, () => { }, this);
        dim.on(Node.EventType.TOUCH_END, () => { }, this);

        const wrap = card(layer, 620, 860, 30, hex(C.card), hex(C.ink), 5);
        text(wrap, '怎么玩', 0, 370, { size: 23, color: C.teal, bold: true });
        text(wrap, '三种题，一个比一个难', 0, 316, { size: 40, color: C.ink, bold: true });

        const rows = [
            '1  闯关共 30 关，每关 10 题；关内由易到难，越往后越烧脑。',
            '2  图片题与文字题都是点字填空，填满自动判定；点格子可收字。',
            '3  脑筋急转弯是三选一，选错本题即结束，没有第二次机会。',
            '4  满分 3 星：答对 10 题 3 星，8-9 题 2 星，6-7 题 1 星。',
            '5  拿到 1 星即解锁下一关，星星累计显示在选关页。',
            '6  偷偷瞄一眼：点亮一个字或划掉一个错误选项，用得越多得分越少。',
            '7  一口道破：直接告诉你答案，本题不计分、连击清零。',
        ];
        rows.forEach((s, i) => {
            text(wrap, s, -272, 250 - i * 62, {
                size: 20, color: C.inkSoft, align: 'left', ax: 0, ay: 1, wrap: 544, lineHeight: 30,
            });
        });

        this.bigButton(wrap, '知道了', 0, -352, 520, 88, C.red, () => {
            this.play('click');
            this.closeModal();
        });
    }

    private nextQuestion(): void {
        if (this.index + 1 >= this.questions.length) {
            if (this.mode === 'brain') this.showBrainResult();
            else this.showLevelResult();
            return;
        }
        this.markedOpts = {};
        this.loadQuestion(this.index + 1);
    }

    /* ============================================================
     * 结算
     * ============================================================ */
    private showLevelResult(): void {
        this.playing = false;
        this.clearScreen();
        this.closeModal();
        const L = this.screenLayer;

        const correct = this.results.filter((r) => r.ok).length;
        const stars = correct >= 10 ? 3 : correct >= 8 ? 2 : correct >= 6 ? 1 : 0;
        Store.recordLevel(this.save, this.level, stars, this.score);
        Store.save(this.save);

        const rating = stars === 3 ? '这关没难住你' : stars === 2 ? '差一点满分' : stars === 1 ? '过关了，还能更好' : '再试一次吧';
        const sub = stars === 0
            ? '答对 6 题才算过关，先把前面的关再练练'
            : '第 ' + this.level + ' 关 · 答对 ' + correct + ' / ' + this.questions.length + ' 题';

        text(L, '本关结算', 0, 588, { size: 22, color: C.muted });
        this.stars(stars, 0, 520, L, 54);
        text(L, rating, 0, 452, { size: 40, color: stars > 0 ? C.red : C.muted, bold: true });
        text(L, sub, 0, 404, { size: 21, color: C.muted });

        text(L, String(this.score), -16, 336, { size: 78, color: C.red, align: 'right', ax: 1, bold: true });
        text(L, '分', 10, 312, { size: 20, color: C.muted, ax: 0 });

        // 逐题九宫格
        this.results.slice(0, PER_LEVEL).forEach((r, i) => {
            const col = i % 5;
            const row = Math.floor(i / 5);
            const box = card(L, 108, 84, 14, hex(r.ok ? C.card : '#F4E8D8'), hex(r.ok ? C.line : '#D8C3A6'), 2);
            box.setPosition(-234 + col * 118, 208 - row * 96, 0);
            text(box, r.a.length > 6 ? r.a.slice(0, 6) : r.a, 0, 12,
                { size: r.a.length > 4 ? 15 : 17, color: r.ok ? C.ink : C.muted, bold: true, wrap: 96 });
            text(box, r.ok ? '★'.repeat(r.stars) : '未中', 0, -25,
                { size: 15, color: r.ok ? C.gold : C.muted });
        });

        this.bigButton(L, '再挑战一次', 0, -70, 560, 96, C.red, () => {
            this.play('click');
            this.startLevel(this.level);
        });
        this.bigButton(L, '返回选关', 0, -182, 560, 84, C.card, () => {
            this.play('click');
            this.showLevelSelect();
        }, true, 30);

        const copy = text(L, '复制战报', 0, -258, { size: 20, color: C.muted });
        copy.node.on(Node.EventType.TOUCH_END, () => this.copyReport('闯关第 ' + this.level + ' 关', stars), this);
    }

    private showBrainResult(): void {
        this.playing = false;
        this.clearScreen();
        this.closeModal();
        const L = this.screenLayer;

        const correct = this.results.filter((r) => r.ok).length;
        const isBest = this.score > this.save.brainBest;
        if (isBest) {
            this.save.brainBest = this.score;
            Store.save(this.save);
        }

        text(L, '急转弯 · 本轮成绩', 0, 560, { size: 22, color: C.muted });
        text(L, correct >= 9 ? '脑回路清奇' : correct >= 6 ? '反应很快' : correct >= 3 ? '还行还行' : '下次一定',
            0, 480, { size: 46, color: C.red, bold: true });
        text(L, '答对 ' + correct + ' / ' + this.questions.length + ' 题' + (isBest ? ' · 新纪录' : ''),
            0, 424, { size: 21, color: isBest ? C.teal : C.muted });

        text(L, String(this.score), -16, 340, { size: 78, color: C.red, align: 'right', ax: 1, bold: true });
        text(L, '分', 10, 316, { size: 20, color: C.muted, ax: 0 });

        this.results.slice(0, BRAIN_PER_ROUND).forEach((r, i) => {
            const col = i % 5;
            const row = Math.floor(i / 5);
            const box = card(L, 108, 76, 14, hex(r.ok ? C.card : '#F4E8D8'), hex(r.ok ? C.line : '#D8C3A6'), 2);
            box.setPosition(-234 + col * 118, 208 - row * 88, 0);
            text(box, r.ok ? '答对' : '答错', 0, 10, { size: 17, color: r.ok ? C.teal : C.muted, bold: true });
            text(box, r.a.length > 4 ? r.a.slice(0, 4) : r.a, 0, -16, { size: 14, color: C.muted, wrap: 96 });
        });

        this.bigButton(L, '再来一轮', 0, -70, 560, 96, C.red, () => {
            this.play('click');
            this.startBrain();
        });
        this.bigButton(L, '回首页', 0, -182, 560, 84, C.card, () => {
            this.play('click');
            this.showHome();
        }, true, 30);

        text(L, '历史最高 ' + this.save.brainBest + ' 分', 0, -258, { size: 20, color: C.muted });
    }

    /* ============================================================
     * 杂项
     * ============================================================ */
    private copyReport(where: string, stars: number): void {
        const correct = this.results.filter((r) => r.ok).length;
        const txt = '我在《猜你猜不着》' + where + '拿了 ' + this.score + ' 分，答对 '
            + correct + ' / ' + this.results.length + ' 题' + (stars ? '，' + stars + ' 颗星' : '')
            + '。三十关成语加脑筋急转弯，你能猜出来吗？';
        const g: any = globalThis as any;
        if (typeof g.wx !== 'undefined' && g.wx.setClipboardData) {
            g.wx.setClipboardData({ data: txt });
        } else if (typeof g.tt !== 'undefined' && g.tt.setClipboardData) {
            g.tt.setClipboardData({ data: txt });
        } else if (g.navigator && g.navigator.clipboard && g.navigator.clipboard.writeText) {
            g.navigator.clipboard.writeText(txt);
        }
        this.toast('战报已复制');
    }

    private toast(str: string): void {
        const box = card(this.fxLayer, 560, 84, 22, hex(C.ink, 225));
        box.setPosition(0, -120, 0);
        text(box, str, 0, 0, { size: 21, color: '#FFF7EC' });
        const op = box.addComponent(UIOpacity);
        op.opacity = 0;
        anim(0.18, (t) => { op.opacity = 255 * t; }, 'sineOut', () => {
            this.scheduleOnce(() => {
                anim(0.3, (t) => { op.opacity = 255 * (1 - t); }, 'sineIn', () => box.destroy());
            }, 1.5);
        });
    }

    private confetti(): void {
        const colors = [C.red, C.gold, C.teal, '#E4C08A', '#A8C4B8'];
        for (let i = 0; i < 20; i++) {
            const node = n('cf', this.fxLayer, 10, 16);
            const g = node.addComponent(Graphics);
            g.fillColor = hex(colors[i % colors.length]);
            g.rect(-5, -8, 10, 16);
            g.fill();
            const x0 = (Math.random() - 0.5) * 640;
            node.setPosition(x0, 700 + Math.random() * 100, 0);
            const delay = Math.random() * 0.25;
            const dur = 1.1 + Math.random() * 0.5;
            const drift = (Math.random() - 0.5) * 160;
            this.scheduleOnce(() => {
                anim(dur, (t) => {
                    node.setPosition(x0 + drift * t, 700 - 1500 * t, 0);
                    node.angle = 540 * t;
                }, 'quadIn', () => node.destroy());
            }, delay);
        }
    }
}
