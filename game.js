// Frog Hop — a tiny arcade game built from one prompt:
// "Build a tiny arcade game where a hungry frog hops between lily pads to
// catch flies, dodging a heron, with a score, three lives, and levels that
// get faster." No libraries, no network at runtime, plain canvas + JS.
//
// Controls: ArrowLeft / ArrowRight (or A / D) hop between lily pads,
// Space / ArrowUp jump to catch a fly, click a pad to hop to it,
// R restarts after game over. Score +10 per fly, combo bonus for quick
// catches, level up every 8 flies. The heron telegraphs its target pad:
// hop away before it strikes or lose a life. 3 lives.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

const PADS = [110, 290, 470, 650, 830]; // x centres of the lily pads
const PAD_Y = 486;
const FLY_ZONE_TOP = 110, FLY_ZONE_BOTTOM = 390;

const state = {
  mode: 'start', // 'start' | 'play' | 'over'
  score: 0, lives: 3, level: 1, fliesCaught: 0,
  combo: 0, comboTimer: 0, bestCombo: 0,
  time: 0, shake: 0, flash: 0,
  heronTimer: 7, levelFlash: 0,
};
window.__game = state; // exposed so automated play can read score/lives/mode
window.__flies = () => flies.map(f => ({ x: f.x, y: f.y })); // debug hook for the auto-player
window.__heron = () => (heron ? { state: heron.state, targetPad: heron.targetPad } : null);
window.__frog = () => ({ pad: frog.pad, x: frog.x, jumping: frog.jumping, hopping: frog.hopping });

const frog = {
  pad: 2, x: PADS[2], y: PAD_Y, vx: 0, vy: 0,
  hopping: false, hopFrom: 0, hopTo: 0, hopT: 0,
  jumping: false, jumpVy: 0, jumpY: 0,
  facing: 1, invuln: 0, squash: 0,
};

let flies = [];
let particles = [];
let popups = [];
let ripples = [];
let heron = null; // {x, y, state, targetPad, t}
let clouds = [];
let dragonflies = [];
let flyTimer = 0.6;

for (let i = 0; i < 4; i++) {
  clouds.push({ x: Math.random() * W, y: 30 + Math.random() * 70, s: 0.6 + Math.random() * 0.9, v: 6 + Math.random() * 8 });
}
for (let i = 0; i < 3; i++) {
  dragonflies.push({ x: Math.random() * W, y: 60 + Math.random() * 120, t: Math.random() * 10, v: 0.4 + Math.random() * 0.5 });
}

function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function spawnFly() {
  const levelSpeed = 1 + (state.level - 1) * 0.18;
  flies.push({
    x: rand(60, W - 60), y: rand(FLY_ZONE_TOP, FLY_ZONE_BOTTOM),
    bx: 0, by: 0, t: rand(0, 10),
    amp: rand(14, 34), speed: rand(1.2, 2.2) * levelSpeed,
    vx: rand(-26, 26) * levelSpeed, life: rand(5, 8),
    wing: 0, size: rand(9, 13),
  });
}

function spawnRipple(x, y, big) {
  ripples.push({ x, y, r: 4, max: big ? 46 : 26, a: 0.55 });
}

function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = rand(40, 190);
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
                     life: rand(0.35, 0.8), max: 0.8, size: rand(2, 5), color });
  }
}

function popup(x, y, text, color) {
  popups.push({ x, y, text, color: color || '#fff', life: 1 });
}

function hopTo(pad) {
  if (state.mode !== 'play' || frog.hopping || frog.jumping || frog.invuln > 0.9) return;
  pad = clamp(pad, 0, PADS.length - 1);
  if (pad === frog.pad) return;
  frog.hopping = true; frog.hopFrom = frog.x; frog.hopTo = PADS[pad];
  frog.hopT = 0; frog.pad = pad; frog.facing = frog.hopTo > frog.hopFrom ? 1 : -1;
  frog.squash = 0.12;
}

function jump() {
  if (state.mode !== 'play' || frog.jumping || frog.hopping) return;
  frog.jumping = true; frog.jumpVy = -560; frog.jumpY = 0; frog.squash = 0.15;
}

function catchFly(f) {
  const gained = 10 + state.combo * 5;
  state.score += gained;
  state.fliesCaught++;
  state.combo++;
  state.bestCombo = Math.max(state.bestCombo, state.combo);
  state.comboTimer = 2.5;
  burst(f.x, f.y, '#ffd93b', 16);
  burst(f.x, f.y, '#ffffff', 6);
  popup(f.x, f.y - 18, '+' + gained, state.combo > 1 ? '#ffd93b' : '#ffffff');
  if (state.combo > 1) popup(f.x, f.y - 44, 'COMBO x' + state.combo, '#ff9f43');
  if (state.fliesCaught % 8 === 0) {
    state.level++;
    state.levelFlash = 2.2;
    popup(W / 2, 180, 'LEVEL ' + state.level + ' — FASTER!', '#7CFC98');
    burst(W / 2, 180, '#7CFC98', 24);
  }
}

function loseLife(reason) {
  if (frog.invuln > 0 || state.mode !== 'play') return;
  state.lives--;
  state.combo = 0;
  state.shake = 0.5;
  state.flash = 0.35;
  frog.invuln = 2;
  burst(frog.x, frog.y - 30, '#ff5b5b', 22);
  popup(frog.x, frog.y - 70, reason, '#ff6b6b');
  if (state.lives <= 0) {
    state.mode = 'over';
    popup(W / 2, 260, 'GAME OVER', '#ff6b6b');
  }
}

function startHeron() {
  const target = frog.pad; // it aims at the pad the frog is on — hop away!
  heron = { x: -90, y: 90, state: 'enter', targetPad: target, t: 0, warn: 0 };
}

function reset() {
  state.mode = 'play'; state.score = 0; state.lives = 3; state.level = 1;
  state.fliesCaught = 0; state.combo = 0; state.bestCombo = 0;
  state.heronTimer = 7; state.levelFlash = 0; state.flash = 0; state.shake = 0;
  flies = []; particles = []; popups = []; heron = null; flyTimer = 0.4;
  frog.pad = 2; frog.x = PADS[2]; frog.y = PAD_Y;
  frog.hopping = false; frog.jumping = false; frog.invuln = 0;
  spawnFly(); spawnFly();
}

function update(dt) {
  state.time += dt;
  if (state.shake > 0) state.shake -= dt;
  if (state.flash > 0) state.flash -= dt;
  if (state.levelFlash > 0) state.levelFlash -= dt;
  if (frog.invuln > 0) frog.invuln -= dt;
  if (frog.squash > 0) frog.squash -= dt;
  if (state.comboTimer > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = 0;
  }
  for (const c of clouds) { c.x += c.v * dt; if (c.x > W + 90) c.x = -90; }
  for (const d of dragonflies) {
    d.t += dt * d.v;
    d.x += Math.sin(d.t * 0.7) * 30 * dt;
    d.y += Math.cos(d.t * 1.1) * 14 * dt;
  }
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i]; r.r += 55 * dt; r.a -= 0.5 * dt;
    if (r.a <= 0 || r.r > r.max) ripples.splice(i, 1);
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i]; p.life -= dt; p.y -= 34 * dt;
    if (p.life <= 0) popups.splice(i, 1);
  }
  if (state.mode !== 'play') return;

  // frog hop animation
  if (frog.hopping) {
    frog.hopT += dt / 0.22;
    const t = Math.min(1, frog.hopT);
    frog.x = frog.hopFrom + (frog.hopTo - frog.hopFrom) * t;
    frog.y = PAD_Y - Math.sin(t * Math.PI) * 46;
    if (t >= 1) { frog.hopping = false; frog.y = PAD_Y; spawnRipple(frog.x, PAD_Y + 12, false); }
  }
  // frog jump (vertical catch leap)
  if (frog.jumping) {
    frog.jumpVy += 1500 * dt;
    frog.jumpY += frog.jumpVy * dt;
    if (frog.jumpY >= 0) {
      frog.jumping = false; frog.jumpY = 0;
      spawnRipple(frog.x, PAD_Y + 12, true);
    }
  }
  // flies
  flyTimer -= dt;
  if (flyTimer <= 0) { spawnFly(); flyTimer = rand(0.5, 1.1) / (1 + state.level * 0.06); }
  for (let i = flies.length - 1; i >= 0; i--) {
    const f = flies[i];
    f.t += dt * f.speed; f.wing += dt * 40;
    f.x += f.vx * dt + Math.sin(f.t * 2.1) * 26 * dt;
    f.y += Math.cos(f.t * 1.7) * 22 * dt + Math.sin(f.t * 0.9) * 10 * dt;
    f.x = clamp(f.x, 40, W - 40); f.y = clamp(f.y, FLY_ZONE_TOP, FLY_ZONE_BOTTOM);
    if (Math.random() < dt * 0.25) f.vx = rand(-30, 30) * (1 + state.level * 0.1);
    f.life -= dt;
    // catch: frog's mouth (jump apex region) touches the fly
    const fx = frog.x, fy = frog.y + frog.jumpY - 26;
    const dx = f.x - fx, dy = f.y - fy;
    if (dx * dx + dy * dy < 56 * 56) {
      catchFly(f); flies.splice(i, 1); continue;
    }
    if (f.life <= 0) flies.splice(i, 1);
  }
  // heron
  state.heronTimer -= dt;
  if (!heron && state.heronTimer <= 0) startHeron();
  if (heron) {
    heron.t += dt;
    if (heron.state === 'enter') {
      heron.x += 260 * dt;
      if (heron.x > 120) { heron.state = 'aim'; heron.t = 0; }
    } else if (heron.state === 'aim') {
      heron.warn += dt;
      heron.x = 120 + Math.sin(heron.t * 6) * 8;
      if (heron.t > 0.9) { heron.state = 'strike'; heron.t = 0; }
    } else if (heron.state === 'strike') {
      const tx = PADS[heron.targetPad];
      heron.x += (tx - heron.x) * Math.min(1, dt * 14);
      heron.y += (PAD_Y - 40 - heron.y) * Math.min(1, dt * 14);
      if (heron.t > 0.28) {
        if (frog.pad === heron.targetPad && !frog.hopping && !frog.jumping) loseLife('HERON GOT YOU!');
        else if (frog.pad === heron.targetPad) popup(frog.x, frog.y - 80, 'CLOSE!', '#7CFC98');
        heron.state = 'leave'; heron.t = 0;
        spawnRipple(tx, PAD_Y + 14, true);
      }
    } else if (heron.state === 'leave') {
      heron.x += 520 * dt; heron.y -= 260 * dt;
      if (heron.x > W + 120 || heron.t > 1.2) {
        heron = null;
        state.heronTimer = Math.max(3.5, 9 - state.level * 0.8);
      }
    }
  }
}

// ---------- drawing ----------

function drawBackground() {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#8fd8ff'); sky.addColorStop(0.45, '#c9f2d4'); sky.addColorStop(0.46, '#2f9e6e'); sky.addColorStop(1, '#14663f');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  // sun
  ctx.fillStyle = '#fff3a0';
  ctx.beginPath(); ctx.arc(830, 62, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,243,160,.35)';
  ctx.beginPath(); ctx.arc(830, 62, 52, 0, Math.PI * 2); ctx.fill();
  // clouds
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  for (const c of clouds) {
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 46 * c.s, 15 * c.s, 0, 0, Math.PI * 2);
    ctx.ellipse(c.x + 30 * c.s, c.y + 6, 34 * c.s, 12 * c.s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // far bank + reeds
  ctx.fillStyle = '#1d7a4c'; ctx.fillRect(0, 252, W, 26);
  ctx.fillStyle = '#2fae6d';
  for (let x = 20; x < W; x += 46) {
    const h = 34 + ((x * 7) % 26);
    ctx.beginPath(); ctx.moveTo(x, 278); ctx.lineTo(x + 5, 278 - h); ctx.lineTo(x + 10, 278); ctx.fill();
    if (x % 92 === 0) { ctx.fillStyle = '#7a4a21'; ctx.fillRect(x + 2, 278 - h - 12, 6, 12); ctx.fillStyle = '#2fae6d'; }
  }
  // water shimmer
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    const y = 310 + i * 38;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 24) ctx.lineTo(x, y + Math.sin(x * 0.02 + state.time * 1.4 + i) * 4);
    ctx.stroke();
  }
  // dragonflies
  for (const d of dragonflies) {
    ctx.strokeStyle = 'rgba(20,60,90,.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + 16, d.y - 2); ctx.stroke();
    ctx.fillStyle = 'rgba(120,220,255,.85)';
    ctx.beginPath(); ctx.ellipse(d.x - 4, d.y - 6, 9, 3, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(d.x - 4, d.y + 5, 9, 3, 0.5, 0, Math.PI * 2); ctx.fill();
  }
  // ripples
  for (const r of ripples) {
    ctx.strokeStyle = 'rgba(255,255,255,' + r.a + ')'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawPad(x, i) {
  const wob = Math.sin(state.time * 1.2 + i * 1.7) * 2;
  ctx.fillStyle = i === frog.pad ? '#37c978' : '#2aa765';
  ctx.beginPath(); ctx.ellipse(x, PAD_Y + 14 + wob, 74, 22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath(); ctx.ellipse(x - 18, PAD_Y + 8 + wob, 34, 8, -0.2, 0, Math.PI * 2); ctx.fill();
  // flower on some pads
  if (i % 2 === 0) {
    ctx.fillStyle = '#ff8fb3';
    for (let p = 0; p < 5; p++) {
      const a = p * Math.PI * 2 / 5;
      ctx.beginPath(); ctx.arc(x + 34 + Math.cos(a) * 6, PAD_Y - 2 + wob + Math.sin(a) * 6, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#ffd93b'; ctx.beginPath(); ctx.arc(x + 34, PAD_Y - 2 + wob, 4, 0, Math.PI * 2); ctx.fill();
  }
  // heron target warning
  if (heron && heron.state === 'aim' && heron.targetPad === i) {
    ctx.fillStyle = 'rgba(255,60,60,' + (0.35 + 0.3 * Math.sin(state.time * 14)) + ')';
    ctx.beginPath(); ctx.ellipse(x, PAD_Y + 14, 80, 26, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 20px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('!', x, PAD_Y - 26);
  }
}

function drawFrog() {
  const x = frog.x, y = frog.y + frog.jumpY;
  if (frog.invuln > 0 && Math.floor(state.time * 12) % 2 === 0 && state.mode === 'play') return; // blink
  const squashY = frog.squash > 0 ? 0.82 : 1;
  const squashX = frog.squash > 0 ? 1.18 : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(squashX * frog.facing, squashY);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath(); ctx.ellipse(0, 34 - frog.jumpY * 0.1, 34, 8, 0, 0, Math.PI * 2); ctx.fill();
  // body
  ctx.fillStyle = '#3ecf6a';
  ctx.beginPath(); ctx.ellipse(0, 0, 34, 26, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#8cf0a8';
  ctx.beginPath(); ctx.ellipse(0, 10, 24, 14, 0, 0, Math.PI * 2); ctx.fill();
  // feet
  ctx.fillStyle = '#2fae54';
  ctx.beginPath(); ctx.ellipse(-24, 20, 12, 6, 0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(24, 20, 12, 6, -0.4, 0, Math.PI * 2); ctx.fill();
  // eyes
  ctx.fillStyle = '#3ecf6a';
  ctx.beginPath(); ctx.arc(-13, -24, 10, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(13, -24, 10, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(-13, -25, 6.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(13, -25, 6.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111';
  ctx.beginPath(); ctx.arc(-11, -25, 3.2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(15, -25, 3.2, 0, Math.PI * 2); ctx.fill();
  // smile + tongue when jumping
  ctx.strokeStyle = '#14532a'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(0, -6, 12, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  if (frog.jumping) {
    ctx.strokeStyle = '#ff6b81'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(26, -34); ctx.stroke();
  }
  ctx.restore();
}

function drawFly(f) {
  const flap = Math.sin(f.wing) * 0.9;
  ctx.save(); ctx.translate(f.x, f.y);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.beginPath(); ctx.ellipse(-5, -6, 7, 3, -0.6 + flap * 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(5, -6, 7, 3, 0.6 - flap * 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(0, 0, f.size * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd93b';
  ctx.beginPath(); ctx.arc(2, -2, 2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawHeron() {
  if (!heron) return;
  const flap = Math.sin(state.time * 14) * 0.5;
  ctx.save(); ctx.translate(heron.x, heron.y);
  ctx.scale(heron.state === 'leave' ? -1 : 1, 1);
  ctx.fillStyle = '#e8e8ec';
  // wings
  ctx.save(); ctx.rotate(-0.5 + flap * 0.4);
  ctx.beginPath(); ctx.ellipse(-18, -14, 34, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.save(); ctx.rotate(0.4 - flap * 0.4);
  ctx.beginPath(); ctx.ellipse(-14, 8, 30, 9, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  // body + neck + beak
  ctx.beginPath(); ctx.ellipse(0, 0, 30, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#e8e8ec'; ctx.lineWidth = 8; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(22, -6); ctx.quadraticCurveTo(40, -26, 52, -14); ctx.stroke();
  ctx.fillStyle = '#f7b731';
  ctx.beginPath(); ctx.moveTo(50, -18); ctx.lineTo(72, -12); ctx.lineTo(50, -8); ctx.fill();
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(50, -16, 3, 0, Math.PI * 2); ctx.fill();
  // legs
  ctx.strokeStyle = '#333'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-8, 10); ctx.lineTo(-12, 26); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(6, 10); ctx.lineTo(4, 26); ctx.stroke();
  ctx.restore();
  if (heron.state === 'aim') {
    ctx.strokeStyle = 'rgba(255,60,60,.9)'; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(heron.x, heron.y + 20); ctx.lineTo(PADS[heron.targetPad], PAD_Y - 10); ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawHUD() {
  ctx.fillStyle = 'rgba(8,32,20,.72)';
  ctx.fillRect(0, 0, W, 58);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 26px "Trebuchet MS", sans-serif';
  ctx.fillText('🐸 FROG HOP', 16, 38);
  ctx.font = 'bold 22px "Trebuchet MS", sans-serif';
  ctx.fillText('SCORE  ' + state.score, 230, 38);
  ctx.fillText('LEVEL  ' + state.level, 470, 38);
  ctx.fillStyle = state.combo > 1 ? '#ffd93b' : '#fff';
  ctx.fillText(state.combo > 1 ? 'COMBO x' + state.combo : 'FLIES  ' + state.fliesCaught, 640, 38);
  // lives as hearts
  for (let i = 0; i < 3; i++) {
    const x = 880 + i * 28, y = 30;
    ctx.fillStyle = i < state.lives ? '#ff5b7f' : 'rgba(255,255,255,.25)';
    ctx.beginPath();
    ctx.moveTo(x, y + 8);
    ctx.bezierCurveTo(x - 11, y - 2, x - 6, y - 11, x, y - 4);
    ctx.bezierCurveTo(x + 6, y - 11, x + 11, y - 2, x, y + 8);
    ctx.fill();
  }
  // objective strip
  ctx.fillStyle = 'rgba(8,32,20,.55)';
  ctx.fillRect(0, 58, W, 26);
  ctx.fillStyle = '#d9ffe6'; ctx.font = '16px "Trebuchet MS", sans-serif';
  ctx.fillText('Catch flies to score — hop away when the heron aims at your pad!', 16, 76);
  if (state.levelFlash > 0) {
    ctx.fillStyle = 'rgba(124,252,152,' + Math.min(1, state.levelFlash) + ')';
    ctx.font = 'bold 34px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('LEVEL ' + state.level + '!', W / 2, 150);
    ctx.textAlign = 'left';
  }
}

function drawOverlay() {
  if (state.mode === 'start') {
    ctx.fillStyle = 'rgba(6,26,16,.62)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff'; ctx.font = 'bold 64px "Trebuchet MS", sans-serif';
    ctx.fillText('🐸 FROG HOP', W / 2, 190);
    ctx.fillStyle = '#ffd93b'; ctx.font = 'bold 26px "Trebuchet MS", sans-serif';
    ctx.fillText('One prompt. One hungry frog. One heron.', W / 2, 240);
    ctx.fillStyle = '#eafff1'; ctx.font = '21px "Trebuchet MS", sans-serif';
    ctx.fillText('Hop between lily pads, jump to catch flies,', W / 2, 300);
    ctx.fillText('and hop away when the heron dives at your pad.', W / 2, 330);
    ctx.fillText('3 lives · level up every 8 flies · it gets faster', W / 2, 360);
    ctx.fillStyle = '#7CFC98'; ctx.font = 'bold 28px "Trebuchet MS", sans-serif';
    ctx.fillText('Press SPACE or CLICK to play', W / 2, 440);
    ctx.fillStyle = '#cfe9d8'; ctx.font = '18px "Trebuchet MS", sans-serif';
    ctx.fillText('← → hop · SPACE jump · R restart', W / 2, 480);
    ctx.textAlign = 'left';
  } else if (state.mode === 'over') {
    ctx.fillStyle = 'rgba(20,4,4,.66)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff6b6b'; ctx.font = 'bold 58px "Trebuchet MS", sans-serif';
    ctx.fillText('GAME OVER', W / 2, 230);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 30px "Trebuchet MS", sans-serif';
    ctx.fillText('Score: ' + state.score + '   ·   Flies: ' + state.fliesCaught +
                 '   ·   Best combo x' + state.bestCombo, W / 2, 290);
    ctx.fillStyle = '#ffd93b'; ctx.font = '24px "Trebuchet MS", sans-serif';
    ctx.fillText('The heron wins this round.', W / 2, 330);
    ctx.fillStyle = '#7CFC98'; ctx.font = 'bold 28px "Trebuchet MS", sans-serif';
    ctx.fillText('Press R or CLICK to play again', W / 2, 410);
    ctx.textAlign = 'left';
  }
}

function draw() {
  ctx.save();
  if (state.shake > 0) {
    ctx.translate(rand(-6, 6) * state.shake * 2, rand(-4, 4) * state.shake * 2);
  }
  drawBackground();
  PADS.forEach(drawPad);
  for (const f of flies) drawFly(f);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawHeron();
  drawFrog();
  for (const p of popups) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color; ctx.font = 'bold 22px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'left';
  drawHUD();
  drawOverlay();
  if (state.flash > 0) {
    ctx.fillStyle = 'rgba(255,40,40,' + state.flash * 0.5 + ')';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') { hopTo(frog.pad - 1); e.preventDefault(); }
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') { hopTo(frog.pad + 1); e.preventDefault(); }
  else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    if (state.mode === 'start') reset();
    else jump();
    e.preventDefault();
  } else if (e.code === 'KeyR') {
    if (state.mode === 'over' || state.mode === 'play') reset();
  } else if (e.code === 'Enter') {
    if (state.mode !== 'play') reset();
  }
});

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) * (W / rect.width);
  const y = (e.clientY - rect.top) * (H / rect.height);
  if (state.mode !== 'play') { reset(); return; }
  let best = 0, bestD = 1e9;
  PADS.forEach((px, i) => { const d = Math.abs(px - x); if (d < bestD) { bestD = d; best = i; } });
  if (y > 380) hopTo(best);
  else jump();
});

spawnFly(); spawnFly(); spawnFly(); spawnFly();
requestAnimationFrame(loop);
