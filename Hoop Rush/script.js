/* Hoop Rush convertido para JavaScript puro: motor, áudio, recordes e interface. */
/**
 * SoundFX — sintetizador de sons via WebAudio (sem assets externos).
 * Todos os sons são gerados proceduralmente: quique, arremesso,
 * swish, cesta, combo, buzzer e cliques de UI.
 */
class SoundFX {
    constructor() {
        this.ctx = null;
        this.master = null;
        this.noiseBuf = null;
        this.muted = false;
    }
    setMuted(m) {
        this.muted = m;
        if (this.master)
            this.master.gain.value = m ? 0 : 0.5;
    }
    /** Deve ser chamado dentro de um gesto do usuário (toque/clique/tecla). */
    ensure() {
        if (!this.ctx) {
            const AC = window.AudioContext ||
                window
                    .webkitAudioContext;
            if (!AC)
                return;
            this.ctx = new AC();
            this.master = this.ctx.createGain();
            this.master.gain.value = this.muted ? 0 : 0.5;
            this.master.connect(this.ctx.destination);
            const len = this.ctx.sampleRate;
            this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
            const d = this.noiseBuf.getChannelData(0);
            for (let i = 0; i < len; i++)
                d[i] = Math.random() * 2 - 1;
        }
        if (this.ctx.state === "suspended")
            void this.ctx.resume();
    }
    tone(freq, dur, type, vol, slideTo, delay = 0) {
        if (!this.ctx || !this.master || this.muted)
            return;
        const t0 = this.ctx.currentTime + delay;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(Math.max(20, freq), t0);
        if (slideTo)
            o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        o.connect(g);
        g.connect(this.master);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
    }
    noise(dur, vol, filterFreq, type, slideTo, delay = 0) {
        if (!this.ctx || !this.master || !this.noiseBuf || this.muted)
            return;
        const t0 = this.ctx.currentTime + delay;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const f = this.ctx.createBiquadFilter();
        f.type = type;
        f.frequency.setValueAtTime(filterFreq, t0);
        if (slideTo)
            f.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        src.connect(f);
        f.connect(g);
        g.connect(this.master);
        src.start(t0);
        src.stop(t0 + dur + 0.05);
    }
    /** Quique da bola — intensidade 0..1 */
    bounce(strength) {
        this.tone(150, 0.09, "sine", 0.55 * strength, 55);
    }
    shoot() {
        this.noise(0.18, 0.22, 1800, "bandpass", 350);
    }
    swish() {
        this.noise(0.28, 0.4, 2600, "highpass");
        this.tone(880, 0.14, "sine", 0.22, 1320, 0.03);
    }
    score() {
        this.tone(660, 0.1, "triangle", 0.32);
        this.tone(990, 0.18, "triangle", 0.32, undefined, 0.08);
    }
    combo(n) {
        const f = 480 + Math.min(n, 8) * 90;
        this.tone(f, 0.12, "square", 0.14, f * 1.5);
    }
    buzzer() {
        this.tone(165, 0.75, "sawtooth", 0.35, 118);
        this.tone(110, 0.75, "square", 0.2, 88);
    }
    click() {
        this.tone(720, 0.05, "square", 0.14);
    }
}

const TRAIL_LEN = 14;
const PARTICLE_COUNT = 420;
const GAME_TIME = 60;
const CONF_COLORS = ["#ff7a1a", "#ffd166", "#ffffff", "#ff5d8f", "#6ee7b7"];
const GOLD_COLORS = ["#ffd166", "#ffb347", "#fff3d6", "#ff9a5a"];
function mulberry32(a) {
    return function () {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function rand(a, b) {
    return a + Math.random() * (b - a);
}
function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
}
class HoopEngine {
    constructor(canvas, cb, sfx, best) {
        this.W = 0;
        this.H = 0;
        this.dpr = 1;
        this.raf = 0;
        this.last = 0;
        this.animT = 0;
        this.ro = null;
        // layout (recalculado no resize)
        this.floorY = 0;
        this.ballR = 20;
        this.rimX = 0;
        this.rimYBase = 0;
        this.rimY = 0;
        this.rimHalf = 30;
        this.rimR = 4;
        this.boardX = 0;
        this.boardW = 8;
        this.boardTop = 0;
        this.boardBottom = 0;
        this.poleX = 0;
        this.gravity = 2000;
        this.maxSpeed = 1800;
        this.minSpeed = 700;
        this.dragK = 6;
        this.spawnMinX = 60;
        this.spawnMaxX = 300;
        this.skyGrad = null;
        this.courtGrad = null;
        this.vigGrad = null;
        this.buildingsFar = [];
        this.buildingsNear = [];
        this.phase = "idle";
        this.score = 0;
        this.combo = 0;
        this.timeLeft = GAME_TIME;
        this.best = 0;
        this.startBest = 0;
        this.recordBroken = false;
        this.idleT = 0;
        this.particles = [];
        this.popups = [];
        this.shake = 0;
        this.netOff = 0;
        this.netVel = 0;
        this.flash = 0;
        // entrada
        this.aimActive = false;
        this.aimId = -1;
        this.aimSX = 0;
        this.aimSY = 0;
        this.aimCX = 0;
        this.aimCY = 0;
        this.kbAngle = 60;
        this.kbPower = 0;
        this.charging = false;
        this.angleShowT = 0;
        this.hasShot = false;
        this.hudCache = { score: -1, timeLeft: -1, combo: -1, best: -1 };
        this.canvas = canvas;
        this.cb = cb;
        this.sfx = sfx;
        this.best = best;
        this.startBest = best;
        const ctx = canvas.getContext("2d");
        if (!ctx)
            throw new Error("Canvas 2D indisponível");
        this.ctx = ctx;
        this.ball = {
            x: 0,
            y: 0,
            vx: 0,
            vy: 0,
            r: 20,
            rot: 0,
            state: "ready",
            scored: false,
            touchedRim: false,
            touchedBoard: false,
            squash: 0,
            spawnT: 1,
            settleT: 0,
            flightT: 0,
            scoredT: 0,
            trailX: new Float32Array(TRAIL_LEN),
            trailY: new Float32Array(TRAIL_LEN),
            trailI: 0,
            trailN: 0,
        };
        for (let i = 0; i < PARTICLE_COUNT; i++) {
            this.particles.push({
                active: false,
                kind: 0,
                x: 0,
                y: 0,
                vx: 0,
                vy: 0,
                life: 0,
                maxLife: 1,
                size: 4,
                color: "#fff",
                rot: 0,
                vr: 0,
                grav: 0,
                drag: 0,
            });
        }
        this.resize = this.resize.bind(this);
        this.onPointerDown = this.onPointerDown.bind(this);
        this.onPointerMove = this.onPointerMove.bind(this);
        this.onPointerUp = this.onPointerUp.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onKeyUp = this.onKeyUp.bind(this);
        this.onVisChange = this.onVisChange.bind(this);
        this.frame = this.frame.bind(this);
        this.ro = new ResizeObserver(this.resize);
        if (canvas.parentElement)
            this.ro.observe(canvas.parentElement);
        canvas.addEventListener("pointerdown", this.onPointerDown);
        canvas.addEventListener("pointermove", this.onPointerMove);
        canvas.addEventListener("pointerup", this.onPointerUp);
        canvas.addEventListener("pointercancel", this.onPointerUp);
        canvas.addEventListener("contextmenu", (e) => e.preventDefault());
        window.addEventListener("keydown", this.onKeyDown);
        window.addEventListener("keyup", this.onKeyUp);
        document.addEventListener("visibilitychange", this.onVisChange);
        this.resize();
        this.respawn();
        this.last = performance.now() / 1000;
        this.raf = requestAnimationFrame(this.frame);
    }
    /* -------------------------------------------------------------- ciclo */
    frame(tms) {
        this.raf = requestAnimationFrame(this.frame);
        const now = tms / 1000;
        let dt = now - this.last;
        this.last = now;
        if (dt > 0.05)
            dt = 0.05;
        if (dt <= 0)
            dt = 0.0001;
        if (this.phase !== "paused") {
            this.animT += dt;
            const steps = clamp(Math.ceil(dt / (1 / 240)), 1, 8);
            const h = dt / steps;
            for (let i = 0; i < steps; i++)
                this.step(h);
            this.updateFx(dt);
        }
        this.render();
        this.emitHud();
    }
    step(dt) {
        // cronômetro
        if (this.phase === "playing") {
            this.timeLeft -= dt;
            if (this.timeLeft <= 0) {
                this.timeLeft = 0;
                this.endGame();
            }
        }
        // carregamento do tiro via teclado
        if (this.phase === "playing" && this.charging) {
            this.kbPower = Math.min(1, this.kbPower + dt / 1.15);
        }
        if (this.angleShowT > 0)
            this.angleShowT -= dt;
        // hoop se move depois de 12 pontos (dificuldade progressiva)
        const moving = this.score >= 12;
        this.rimY = this.rimYBase + (moving ? Math.sin(this.animT * 1.15) * this.H * 0.035 : 0);
        this.boardTop = this.rimY - this.H * 0.17;
        this.boardBottom = this.rimY + this.H * 0.035;
        this.stepBall(dt);
    }
    stepBall(dt) {}
        const b = this.ball;
        if (b.state === "ready") {
            b.spawnT = Math.min(1, b.spawnT + dt * 4);
            // modo atração: arremesso automático atrás do menu
            if (this.phase === "idle") {
                this.idleT += dt;
                if (this.idleT > 0.8) {
                    b.vx = rand(180, 460) * (Math.random() < 0.75 ? 1 : -0.6);
                    b.vy = -rand(this.H * 0.85, this.H * 1.35);
                    b.state = "flying";
                    b.flightT = 0;
                    b.settleT = 0;
                }
            }
            return;
        }
        b.flightT += dt;
        const prevY = b.y;
        b.vy += this.gravity * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.rot += (b.vx / b.r) * dt * 0.6;
        b.squash *= Math.exp(-9 * dt);
        // rastro
        b.trailX[b.trailI] = b.x;
        b.trailY[b.trailI] = b.y;
        b.trailI = (b.trailI + 1) % TRAIL_LEN;
        b.trailN = Math.min(TRAIL_LEN, b.trailN + 1);
        // paredes
        if (b.x - b.r < 0) {
            b.x = b.r;
            if (b.vx < 0) {
                b.vx = -b.vx * 0.6;
                this.onBounce(Math.abs(b.vx), b.x, b.y);
            }
        }
        if (b.x + b.r > this.W) {
            b.x = this.W - b.r;
            if (b.vx > 0) {
                b.vx = -b.vx * 0.6;
                this.onBounce(Math.abs(b.vx), b.x, b.y);
            }
        }
        if (b.y - b.r < 0) {
            b.y = b.r;
            if (b.vy < 0)
                b.vy = -b.vy * 0.6;
        }
        // chão
        if (b.y + b.r > this.floorY) {
            b.y = this.floorY - b.r;
            if (b.vy > 0) {
                const impact = b.vy;
                b.vy = -b.vy * 0.62;
                b.vx *= 0.92;
                b.squash = Math.min(0.42, impact / 2800);
                this.onBounce(impact, b.x, this.floorY);
                if (Math.abs(b.vy) < 90)
                    b.vy = 0;
            }
        }
        if (!b.scored) {
            // tabela
            const withinY = b.y > this.boardTop - b.r && b.y < this.boardBottom + b.r;
            if (b.vx > 0 && withinY && b.x + b.r > this.boardX && b.x < this.boardX) {
                b.x = this.boardX - b.r;
                b.vx = -b.vx * 0.55;
                b.touchedBoard = true;
                this.onBounce(Math.abs(b.vx) * 1.2, b.x + b.r, b.y);
            }
            if (b.vy > 0 &&
                b.y + b.r > this.boardTop &&
                b.y < this.boardTop &&
                b.x + b.r > this.boardX &&
                b.x - b.r < this.boardX + this.boardW) {
                b.y = this.boardTop - b.r;
                b.vy = -b.vy * 0.55;
                b.touchedBoard = true;
            }
            // aros (dois pontos circulares)
            this.collideRim(b, this.rimX - this.rimHalf, this.rimY);
            this.collideRim(b, this.rimX + this.rimHalf, this.rimY);
        }
        // cesta: centro da bola cruza o plano do aro descendo
        if (!b.scored &&
            b.vy > 0 &&
            prevY <= this.rimY &&
            b.y > this.rimY &&
            Math.abs(b.x - this.rimX) < this.rimHalf - b.r * 0.35) {
            this.onScore();
        }
        // resolução da jogada
        if (b.scored) {
            b.scoredT += dt;
            if (b.scoredT > 1.1 || b.y - b.r > this.H + 60)
                this.respawn();
        }
        else {
            const speed = Math.hypot(b.vx, b.vy);
            const onFloor = b.y + b.r >= this.floorY - 0.5;
            if (onFloor && speed < 70)
                b.settleT += dt;
            else
                b.settleT = 0;
            if (b.settleT > 0.35 || b.flightT > 7)
                this.onMiss();
        }
        // chama do combo
        {if (this.combo >= 3 && this.phase === "playing") }
            {for (let i = 0; i < 2; i++) }
                this.spawnParticle(2, b.x + rand)(-b.r * 0.5, b.r * 0.5), b.y + rand(-b.r * 0.5, )
