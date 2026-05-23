(function() {
'use strict';

// ── Accessibility panel ──────────────────────────────────
const accBtn = document.getElementById('accBtn');
const accPanel = document.getElementById('accPanel');
const darkToggle = document.getElementById('darkToggle');

function applyPrefs() {
  const dark = localStorage.getItem('dark') === '1';
  const size = localStorage.getItem('size') || 'md';
  const font = localStorage.getItem('font') || 'default';
  document.body.classList.toggle('dark-mode', dark);
  darkToggle.checked = dark;
  ['sm','md','lg'].forEach(s => document.body.classList.toggle('size-'+s, s===size));
  ['sans','serif','mono'].forEach(f => document.body.classList.toggle('font-'+f, f===font && f!=='default'));
  document.querySelectorAll('[data-size]').forEach(b => b.classList.toggle('active', b.dataset.size===size));
  document.querySelectorAll('[data-font]').forEach(b => b.classList.toggle('active', b.dataset.font===font));
}
applyPrefs();
accBtn.addEventListener('click', e => { e.stopPropagation(); accPanel.classList.toggle('open'); });
document.addEventListener('click', e => { if (!accPanel.contains(e.target) && e.target!==accBtn) accPanel.classList.remove('open'); });
darkToggle.addEventListener('change', () => { localStorage.setItem('dark', darkToggle.checked?'1':'0'); applyPrefs(); if(typeof drawPlot==='function') { drawPlot(); drawHovmoller(); } });
document.querySelectorAll('[data-size]').forEach(b => b.addEventListener('click', () => { localStorage.setItem('size', b.dataset.size); applyPrefs(); }));
document.querySelectorAll('[data-font]').forEach(b => b.addEventListener('click', () => { localStorage.setItem('font', b.dataset.font); applyPrefs(); }));

// ── Simulator ────────────────────────────────────────────
const canvas    = document.getElementById('plotCanvas');
const ctx       = canvas.getContext('2d');
const wrap      = canvas.parentElement;
const fluxCanvas = document.getElementById('fluxCanvas');
const fluxCtx   = fluxCanvas.getContext('2d');
const fluxWrap  = fluxCanvas.parentElement;
const hmCanvas  = document.getElementById('hmCanvas');
const hmCtx     = hmCanvas.getContext('2d');
const hmWrap    = hmCanvas.parentElement;

// Hovmöller constants
const HM_W = 512, HM_H = 256;
let hmBuf  = null;   // ImageData (HM_W × HM_H, RGBA) — painted pixel buffer
let hmRaw  = null;   // Float32Array (HM_W × HM_H) — raw T value per pixel; allows recolor on scale change
let hmFilledRows = 0;
let hmLastRow = HM_H - 1;
let hmTimes = null;  // kept for compat
let hmGlobalMin = Infinity, hmGlobalMax = -Infinity; // true T extremes across entire run
let hmNeedsFullRefresh = false; // set when global scale expands; triggers full recolor on next draw
let hmPrevT = null;  // T profile at hmLastRow — used for temporal interpolation between frames

// DOM refs
const elCoord       = document.getElementById('coordSystem');
const elCylModeRow      = document.getElementById('cylModeRow');
const elCylMode         = document.getElementById('cylindricalMode');
const elRadialFillRow   = document.getElementById('radialFillRow');
const elRadialFill      = document.getElementById('radialFill');
const elRInnerRow       = document.getElementById('rInnerRow');
const elRInner          = document.getElementById('rInner');
const elLength      = document.getElementById('domainLength');
const elNpts        = document.getElementById('numGridPoints');
const elDxDisp      = document.getElementById('dxDisplay');
const elMatMode     = document.getElementById('matMode');
const elAlpha       = document.getElementById('alpha');
const elK           = document.getElementById('kCond');
const elRho         = document.getElementById('rho');
const elCp          = document.getElementById('cp');
const elAlphaComp   = document.getElementById('alphaComputed');
const elBcLType     = document.getElementById('bcLeftType');
const elBcLVal      = document.getElementById('bcLeftValue');
const elBcLUnit     = document.getElementById('bcLeftUnit');
const elBcLLabel    = document.getElementById('bcLeftLabel');
const elBcLRobinRow = document.getElementById('bcLeftRobinRow');
const elBcLTinf     = document.getElementById('bcLeftTinf');
const elBcRType     = document.getElementById('bcRightType');
const elBcRVal      = document.getElementById('bcRightValue');
const elBcRUnit     = document.getElementById('bcRightUnit');
const elBcRLabel    = document.getElementById('bcRightLabel');
const elBcRRobinRow = document.getElementById('bcRightRobinRow');
const elBcRTinf     = document.getElementById('bcRightTinf');
const elSrcS        = document.getElementById('sourceS');
const elT0          = document.getElementById('initialTemp');
const elIcType      = document.getElementById('icType');
const elIcTleft     = document.getElementById('icTleft');
const elIcTright    = document.getElementById('icTright');
const elIcStepPos   = document.getElementById('icStepPos');
const elIcGbg       = document.getElementById('icGbg');
const elIcGamp      = document.getElementById('icGamp');
const elIcGctr      = document.getElementById('icGctr');
const elIcGwid      = document.getElementById('icGwid');
const elTtotal      = document.getElementById('totalTime');
const elDt          = document.getElementById('dtInput');
const elDtMax       = document.getElementById('dtMaxDisplay');
const elBtnRun      = document.getElementById('btnRun');
const elBtnPause    = document.getElementById('btnPause');
const elBtnReset    = document.getElementById('btnReset');
const elBtnSS         = document.getElementById('btnSteadyState');
const elBtnClearSS    = document.getElementById('btnClearSS');
const elBtnExport     = document.getElementById('btnExportCSV');
const elExportMode    = document.getElementById('exportMode');
const elExportItvRow  = document.getElementById('exportIntervalRow');
const elExportItv     = document.getElementById('exportInterval');
const elExportDx      = document.getElementById('exportDx');
const elExportCount   = document.getElementById('exportCountNote');
const elStatusDot   = document.getElementById('statusDot');
const elStatusLbl   = document.getElementById('statusLabel');
const elSimTime     = document.getElementById('simTimeDisplay');
const elStep        = document.getElementById('stepDisplay');
const elCoordDisp   = document.getElementById('coordDisplay');
const elStabDisp    = document.getElementById('stabilityDisplay');
const elTauDisp     = document.getElementById('tauDisplay');

// Safe number parser — avoids the `0 || default` pitfall
const parseN = (el, def) => { const v = parseFloat(el.value); return isNaN(v) ? def : v; };
const parseI = (el, def) => { const v = parseInt(el.value, 10); return isNaN(v) ? def : v; };

// State
let coordSys = 'cartesian', cylMode = 'radial', radialMode = 'solid';
let L = 100, N = 51, dx = 0, rInner = 10;
let yMinOvr = null, yMaxOvr = null; // null = auto-scale; set by scroll wheel
let plotYMin = 0, plotYMax = 500;   // updated each draw, read by scroll handler
let alpha = 100, kCond = 0.2, rhoV = 0.008, cpV = 0.5;
let bcLType = 'dirichlet', bcLVal = 100, bcLTinf = 20;
let bcRType = 'dirichlet', bcRVal = 20,  bcRTinf = 20;
let srcS = 0;
let T0 = 25, tTotal = 10, dtReq = 0.001;
let icType = 'uniform';
let icTleft = 100, icTright = 20, icStepPos = 50;
let icGbg = 20, icGamp = 80, icGctr = 50, icGwid = 15;

// CSV export buffer
let csvBuffer    = [];   // [{ t, T: Float64Array, Q: Float64Array }]
let csvNextTime  = 0;    // next scheduled snapshot (interval mode)

let grid = null, T = null, Tss = null;
let showSS = false, simTime = 0, step = 0;
let running = false, paused = false, rafId = null, lastTs = null;

function readUI() {
  coordSys   = elCoord.value;
  cylMode    = elCylMode.value;
  radialMode = elRadialFill.value;
  L          = Math.max(0.1, parseN(elLength, 100));
  rInner     = Math.max(0.01, Math.min(L * 0.999, parseN(elRInner, 10)));
  N        = Math.max(3, Math.min(501, parseI(elNpts, 51)));
  kCond = Math.max(1e-9, parseN(elK, 0.2));
  if (elMatMode.value === 'alpha') {
    alpha = Math.max(1e-9, parseN(elAlpha, 100));
  } else {
    rhoV  = Math.max(1e-9, parseN(elRho, 0.008));
    cpV   = Math.max(1e-6, parseN(elCp, 0.5));
    alpha = kCond / (rhoV * cpV);
  }
  bcLType  = elBcLType.value;
  bcLVal   = parseN(elBcLVal, 0);
  bcLTinf  = parseN(elBcLTinf, 20);
  bcRType  = elBcRType.value;
  bcRVal   = parseN(elBcRVal, 20);
  bcRTinf  = parseN(elBcRTinf, 20);
  srcS     = parseN(elSrcS, 0);
  T0       = parseN(elT0, 25);
  icType   = elIcType.value;
  icTleft  = parseN(elIcTleft,  100);
  icTright = parseN(elIcTright,  20);
  icStepPos = Math.max(0, Math.min(100, parseN(elIcStepPos, 50)));
  icGbg    = parseN(elIcGbg,  20);
  icGamp   = parseN(elIcGamp, 80);
  icGctr   = Math.max(0, Math.min(100, parseN(elIcGctr, 50)));
  icGwid   = Math.max(0.1, parseN(elIcGwid, 15));
  tTotal   = Math.max(1e-6, parseN(elTtotal, 10));
  dtReq    = Math.max(1e-12, parseN(elDt, 0.001));
}

function isRadialGeom() {
  return coordSys === 'spherical' ||
         (coordSys === 'cylindrical' && cylMode === 'radial');
}
function needsSymmetry() {
  return isRadialGeom() && radialMode === 'solid';
}

function enforceBCs() {
  if (needsSymmetry()) {
    // Always reset to zero-flux symmetry BC — never allow non-zero flux at r=0
    bcLType = 'neumann';
    bcLVal  = 0;
    elBcLType.value = 'neumann';
    elBcLType.disabled = true;
    elBcLVal.value = '0';
    elBcLVal.disabled = true;
    elBcLLabel.textContent = 'Inner  (r = 0, symmetry)';
    elBcRLabel.textContent = 'Outer  (r = R)';
  } else {
    elBcLType.disabled = false;
    elBcLVal.disabled  = false;
    const isAxial   = coordSys === 'cylindrical' && cylMode === 'axial';
    const isAnnular = isRadialGeom() && radialMode === 'annular';
    elBcLLabel.textContent = isAnnular ? `Inner  (r = ${rInner.toPrecision(3)} mm)`
        : isAxial ? 'Left / Inner  (z = 0)' : 'Left / Inner  (x = 0)';
    elBcRLabel.textContent = isAnnular ? 'Outer  (r = R)'
        : isAxial ? 'Right / Outer  (z = L)' : 'Right / Outer  (x = L)';
  }
  elBcLUnit.textContent = bcLType === 'dirichlet' ? '°C'
                        : bcLType === 'robin'     ? 'W mm⁻² °C⁻¹'
                        : bcLType === 'radiation' ? '(0–1)'  : 'W mm⁻²';
  elBcRUnit.textContent = bcRType === 'dirichlet' ? '°C'
                        : bcRType === 'robin'     ? 'W mm⁻² °C⁻¹'
                        : bcRType === 'radiation' ? '(0–1)'  : 'W mm⁻²';
  const lNeedsRow = (bcLType === 'robin' || bcLType === 'radiation') && !needsSymmetry();
  elBcLRobinRow.style.display = lNeedsRow ? '' : 'none';
  elBcRRobinRow.style.display = (bcRType === 'robin' || bcRType === 'radiation') ? '' : 'none';
}

function updateGeomRows() {
  elCylModeRow.style.display    = coordSys === 'cylindrical' ? 'flex' : 'none';
  const showRadial = isRadialGeom();
  elRadialFillRow.style.display = showRadial ? 'flex' : 'none';
  elRInnerRow.style.display     = (showRadial && radialMode === 'annular') ? 'flex' : 'none';
}

function buildGrid() {
  const r0 = (isRadialGeom() && radialMode === 'annular') ? rInner : 0;
  dx = (L - r0) / (N - 1);
  grid = new Float64Array(N);
  for (let i = 0; i < N; i++) grid[i] = r0 + i * dx;
  elDxDisp.textContent = dx.toPrecision(4) + ' mm';
}

function updateAlphaComp() {
  const ac = kCond / (rhoV * cpV);
  elAlphaComp.textContent = ac < 0.001 ? ac.toExponential(3)
                          : ac < 1000  ? parseFloat(ac.toPrecision(4)).toString()
                          : ac.toExponential(3);
}

function maxStableDt() {
  if (dx <= 0 || alpha <= 0) return Infinity;
  const dx2 = dx * dx;
  if (coordSys === 'cartesian' || (coordSys === 'cylindrical' && cylMode === 'axial'))
    return 0.5 * dx2 / alpha;
  if (coordSys === 'cylindrical')  // radial
    return 0.25 * dx2 / alpha;
  return (1.0 / 6.0) * dx2 / alpha; // spherical
}

function effectiveDt() {
  const dtMax = maxStableDt();
  return dtMax === Infinity ? dtReq : Math.min(dtReq, dtMax * 0.999);
}

function updateDtDisplay() {
  const dtMax = maxStableDt();
  if (dtMax === Infinity) {
    elDtMax.textContent = 'N/A';
    elDtMax.className = 'ctrl-badge';
  } else {
    elDtMax.textContent = dtMax.toExponential(3) + ' s';
    elDtMax.className = 'ctrl-badge ' + (dtReq > dtMax * 1.01 ? 'warn' : 'ok');
  }
  updateStabDisplay();
  updateTauDisplay();
}

function updateStabDisplay() {
  const dtMax = maxStableDt();
  const dtE   = effectiveDt();
  const stable = dtE <= dtMax * 1.001;
  elStabDisp.innerHTML = stable
    ? `<span class="stab-badge ok">✓ Stable</span>`
    : `<span class="stab-badge warn">⚠ Limited</span>`;
}

function thermalTau() {
  if (!L || !alpha) return null;
  // First eigenvalue squared for each geometry
  // Cartesian/axial: π²   Spherical: π²   Cylindrical radial: ζ₁²=5.7832 (J₀ root)
  const zeta2 = (coordSys === 'cylindrical' && cylMode === 'radial') ? 5.7832 : Math.PI * Math.PI;
  return (L * L) / (zeta2 * alpha);
}

function updateTauDisplay() {
  const tau = thermalTau();
  if (!tau || !isFinite(tau)) { elTauDisp.textContent = '—'; return; }
  const t99 = 5 * tau;
  const fmt = v => v < 1 ? v.toExponential(2) + ' s' : v < 100 ? v.toFixed(1) + ' s' : v.toFixed(0) + ' s';
  elTauDisp.title = `1st-mode time constant τ = L²/(ζ₁²·α) = ${fmt(tau)}. t₉₉ ≈ 5τ is the time for 99% convergence to steady state (Dirichlet outer BC).`;
  elTauDisp.textContent = fmt(t99);
}

function coordLabel() {
  if (coordSys === 'cartesian') return 'Cartesian';
  if (coordSys === 'cylindrical') return cylMode === 'radial' ? 'Cylindrical (r)' : 'Cylindrical (z)';
  return 'Spherical (r)';
}

function initT() {
  T = new Float64Array(N);
  const xMin = grid ? grid[0] : 0;
  const xMax = grid ? grid[N - 1] : L;
  const xSpan = xMax - xMin || 1;

  for (let i = 0; i < N; i++) {
    const xi = grid ? grid[i] : xMin + i * dx;
    const frac = (xi - xMin) / xSpan; // 0 → 1 across domain

    if (icType === 'ramp') {
      T[i] = icTleft + (icTright - icTleft) * frac;
    } else if (icType === 'step') {
      T[i] = frac < icStepPos / 100 ? icTleft : icTright;
    } else if (icType === 'gaussian') {
      const ctr  = icGctr / 100;
      const sig  = icGwid / 100;
      T[i] = icGbg + icGamp * Math.exp(-0.5 * ((frac - ctr) / sig) ** 2);
    } else {
      T[i] = T0; // uniform
    }
  }

  applyDirichlet(T);
  simTime = 0; step = 0;
  Tss = null; showSS = false;
  updateStatusDisplay();
}

function applyDirichlet(arr) {
  if (bcLType === 'dirichlet') arr[0] = bcLVal;
  if (bcRType === 'dirichlet') arr[N - 1] = bcRVal;
}

// Stefan-Boltzmann constant in simulator units: W mm⁻² K⁻⁴
const SIGMA_SB = 5.670374419e-14;

// ── Time stepping ───────────────────────────────────────
function timeStep(dt) {
  const n = N, Tn = T, Tnew = new Float64Array(n);
  const dx2 = dx * dx;
  const r = alpha * dt / dx2;

  // q_into_left/k: effective flux ratio entering domain at left boundary
  function leftQ(T0n) {
    if (bcLType === 'neumann') return bcLVal / kCond;
    if (bcLType === 'robin')   return bcLVal * (bcLTinf - T0n) / kCond;
    if (bcLType === 'radiation') {
      const TK = T0n + 273.15, T8K = bcLTinf + 273.15;
      return bcLVal * SIGMA_SB * (T8K**4 - TK**4) / kCond; // εσ(T∞⁴−T⁴)/k, into domain
    }
    return 0;
  }
  // q_out_right/k: effective flux ratio leaving domain at right boundary
  function rightQ(TNn) {
    if (bcRType === 'neumann') return bcRVal / kCond;
    if (bcRType === 'robin')   return bcRVal * (TNn - bcRTinf) / kCond;
    if (bcRType === 'radiation') {
      const TK = TNn + 273.15, T8K = bcRTinf + 273.15;
      return bcRVal * SIGMA_SB * (TK**4 - T8K**4) / kCond; // εσ(T⁴−T∞⁴)/k, out of domain
    }
    return 0;
  }

  // Cartesian or cylindrical-axial
  if (coordSys === 'cartesian' || (coordSys === 'cylindrical' && cylMode === 'axial')) {
    for (let i = 1; i < n - 1; i++) {
      Tnew[i] = Tn[i] + r * (Tn[i+1] - 2*Tn[i] + Tn[i-1]);
    }
    if (bcLType === 'dirichlet') {
      Tnew[0] = bcLVal;
    } else {
      Tnew[0] = Tn[0] + 2*r*(Tn[1] - Tn[0] + dx * leftQ(Tn[0]));
    }
    if (bcRType === 'dirichlet') {
      Tnew[n-1] = bcRVal;
    } else {
      Tnew[n-1] = Tn[n-1] + 2*r*(Tn[n-2] - Tn[n-1] - dx * rightQ(Tn[n-1]));
    }
  }

  // Cylindrical radial: ∂T/∂t = α(∂²T/∂r² + (1/r)∂T/∂r)
  else if (coordSys === 'cylindrical' && cylMode === 'radial') {
    for (let i = 1; i < n - 1; i++) {
      const ri = grid[i];
      const diff = r * (Tn[i+1] - 2*Tn[i] + Tn[i-1]);
      const conv = (alpha * dt / ri) * (Tn[i+1] - Tn[i-1]) / (2*dx);
      Tnew[i] = Tn[i] + diff + conv;
    }
    if (radialMode === 'solid') {
      Tnew[0] = Tn[0] + 4*r*(Tn[1] - Tn[0]);
    } else if (bcLType === 'dirichlet') {
      Tnew[0] = bcLVal;
    } else {
      const Tg = Tn[1] + 2*dx*leftQ(Tn[0]);
      const diff = r*(Tg - 2*Tn[0] + Tn[1]);
      const conv = (alpha*dt/grid[0])*(Tn[1]-Tg)/(2*dx);
      Tnew[0] = Tn[0] + diff + conv;
    }
    if (bcRType === 'dirichlet') {
      Tnew[n-1] = bcRVal;
    } else {
      const rn = grid[n-1];
      const Tgh = Tn[n-2] - 2*dx*rightQ(Tn[n-1]);
      const diff = r*(Tgh - 2*Tn[n-1] + Tn[n-2]);
      const conv = (alpha*dt/rn)*(Tgh - Tn[n-2])/(2*dx);
      Tnew[n-1] = Tn[n-1] + diff + conv;
    }
  }

  // Spherical: ∂T/∂t = α(∂²T/∂r² + (2/r)∂T/∂r)
  else {
    for (let i = 1; i < n - 1; i++) {
      const ri = grid[i];
      const diff = r * (Tn[i+1] - 2*Tn[i] + Tn[i-1]);
      const conv = (2*alpha * dt / ri) * (Tn[i+1] - Tn[i-1]) / (2*dx);
      Tnew[i] = Tn[i] + diff + conv;
    }
    if (radialMode === 'solid') {
      Tnew[0] = Tn[0] + 6*r*(Tn[1] - Tn[0]);
    } else if (bcLType === 'dirichlet') {
      Tnew[0] = bcLVal;
    } else {
      const Tg = Tn[1] + 2*dx*leftQ(Tn[0]);
      const diff = r*(Tg - 2*Tn[0] + Tn[1]);
      const conv = (2*alpha*dt/grid[0])*(Tn[1]-Tg)/(2*dx);
      Tnew[0] = Tn[0] + diff + conv;
    }
    if (bcRType === 'dirichlet') {
      Tnew[n-1] = bcRVal;
    } else {
      const rn = grid[n-1];
      const Tgh = Tn[n-2] - 2*dx*rightQ(Tn[n-1]);
      const diff = r*(Tgh - 2*Tn[n-1] + Tn[n-2]);
      const conv = (2*alpha*dt/rn)*(Tgh - Tn[n-2])/(2*dx);
      Tnew[n-1] = Tn[n-1] + diff + conv;
    }
  }

  // Copy back; apply source; re-enforce Dirichlet to prevent drift
  for (let i = 0; i < n; i++) T[i] = Tnew[i];
  if (srcS !== 0) for (let i = 0; i < n; i++) T[i] += srcS * dt;
  applyDirichlet(T);
}

// ── Steady-state solver (Thomas algorithm + Picard for radiation) ──────────
function solveSS() {
  const hasRadiation = bcLType === 'radiation' || bcRType === 'radiation';
  // Effective Robin params — overridden each Picard iteration for radiation BCs
  let hLe = bcLVal, tLe = bcLTinf; // left  effective h / T∞
  let hRe = bcRVal, tRe = bcRTinf; // right effective h / T∞

  // Linearise radiation around Tref_K: h_eff = 4εσTref_K³, T∞_eff = Tref − (Tref_K⁴−T∞_K⁴)/(4Tref_K³)
  function radLinL(TrefC) {
    const TK = TrefC + 273.15, T8K = bcLTinf + 273.15;
    hLe = bcLVal * SIGMA_SB * 4 * TK**3;
    tLe = TrefC - (TK**4 - T8K**4) / (4 * TK**3);
  }
  function radLinR(TrefC) {
    const TK = TrefC + 273.15, T8K = bcRTinf + 273.15;
    hRe = bcRVal * SIGMA_SB * 4 * TK**3;
    tRe = TrefC - (TK**4 - T8K**4) / (4 * TK**3);
  }

  // One Thomas solve with current effective params
  function thomasSolve() {
    const n = N;
    const a = new Float64Array(n), b = new Float64Array(n),
          c = new Float64Array(n), d = new Float64Array(n);
    const srcRHS = (srcS !== 0 && alpha > 0) ? -(srcS / alpha) * dx * dx : 0;

    if (coordSys === 'cartesian' || (coordSys === 'cylindrical' && cylMode === 'axial')) {
      for (let i = 1; i < n-1; i++) { a[i]=1; b[i]=-2; c[i]=1; d[i]=srcRHS; }
      // Left
      if (bcLType === 'dirichlet') {
        b[0]=1; c[0]=0; d[0]=bcLVal;
      } else if (bcLType === 'neumann') {
        b[0]=-2; c[0]=2; d[0]=srcRHS - 2*dx*bcLVal/kCond;
      } else { // Robin or Radiation (linearised)
        const hk = hLe*dx/kCond;
        b[0]=-(2+2*hk); c[0]=2; d[0]=srcRHS - 2*hk*tLe;
      }
      // Right
      if (bcRType === 'dirichlet') {
        a[n-1]=0; b[n-1]=1; d[n-1]=bcRVal;
      } else if (bcRType === 'neumann') {
        a[n-1]=2; b[n-1]=-2; d[n-1]=srcRHS + 2*dx*bcRVal/kCond;
      } else { // Robin or Radiation (linearised)
        const hk = hRe*dx/kCond;
        a[n-1]=2; b[n-1]=-(2+2*hk); d[n-1]=srcRHS - 2*hk*tRe;
      }

    } else if (coordSys === 'cylindrical' && cylMode === 'radial') {
      for (let i = 1; i < n-1; i++) {
        const s = dx/(2*grid[i]);
        a[i]=1-s; b[i]=-2; c[i]=1+s; d[i]=srcRHS;
      }
      if (radialMode === 'solid') {
        b[0]=-4; c[0]=4; d[0]=srcRHS;
      } else {
        const s0 = dx/(2*grid[0]);
        if (bcLType === 'dirichlet') {
          b[0]=1; c[0]=0; d[0]=bcLVal;
        } else if (bcLType === 'neumann') {
          b[0]=-2; c[0]=2; d[0]=srcRHS - (1-s0)*2*dx*bcLVal/kCond;
        } else {
          const hk = hLe*dx/kCond;
          b[0]=-(2+(1-s0)*2*hk); c[0]=2; d[0]=srcRHS - (1-s0)*2*hk*tLe;
        }
      }
      if (bcRType === 'dirichlet') {
        a[n-1]=0; b[n-1]=1; c[n-1]=0; d[n-1]=bcRVal;
      } else {
        const sn = dx/(2*grid[n-1]);
        if (bcRType === 'neumann') {
          a[n-1]=2; b[n-1]=-2; c[n-1]=0; d[n-1]=srcRHS + (1+sn)*2*dx*bcRVal/kCond;
        } else {
          const hk = hRe*dx/kCond;
          a[n-1]=2; b[n-1]=-(2+(1+sn)*2*hk); c[n-1]=0; d[n-1]=srcRHS - (1+sn)*2*hk*tRe;
        }
      }

    } else { // spherical
      for (let i = 1; i < n-1; i++) {
        const s = dx/grid[i];
        a[i]=1-s; b[i]=-2; c[i]=1+s; d[i]=srcRHS;
      }
      if (radialMode === 'solid') {
        b[0]=-6; c[0]=6; d[0]=srcRHS;
      } else {
        const s0 = dx/grid[0];
        if (bcLType === 'dirichlet') {
          b[0]=1; c[0]=0; d[0]=bcLVal;
        } else if (bcLType === 'neumann') {
          b[0]=-2; c[0]=2; d[0]=srcRHS - (1-s0)*2*dx*bcLVal/kCond;
        } else {
          const hk = hLe*dx/kCond;
          b[0]=-(2+(1-s0)*2*hk); c[0]=2; d[0]=srcRHS - (1-s0)*2*hk*tLe;
        }
      }
      if (bcRType === 'dirichlet') {
        a[n-1]=0; b[n-1]=1; c[n-1]=0; d[n-1]=bcRVal;
      } else {
        const sn = dx/grid[n-1];
        if (bcRType === 'neumann') {
          a[n-1]=2; b[n-1]=-2; c[n-1]=0; d[n-1]=srcRHS + (1+sn)*2*dx*bcRVal/kCond;
        } else {
          const hk = hRe*dx/kCond;
          a[n-1]=2; b[n-1]=-(2+(1+sn)*2*hk); c[n-1]=0; d[n-1]=srcRHS - (1+sn)*2*hk*tRe;
        }
      }
    }

    // Thomas forward sweep
    const bp = new Float64Array(n), dp = new Float64Array(n);
    bp[0]=b[0]; dp[0]=d[0];
    for (let i=1; i<n; i++) {
      if (Math.abs(bp[i-1]) < 1e-14) return null;
      const w = a[i] / bp[i-1];
      bp[i] = b[i] - w*c[i-1];
      dp[i] = d[i] - w*dp[i-1];
    }
    if (Math.abs(bp[n-1]) < 1e-14) return null;
    const Ts = new Float64Array(n);
    Ts[n-1] = dp[n-1] / bp[n-1];
    for (let i=n-2; i>=0; i--) Ts[i] = (dp[i] - c[i]*Ts[i+1]) / bp[i];
    if (bcLType === 'dirichlet') Ts[0] = bcLVal;
    if (bcRType === 'dirichlet') Ts[n-1] = bcRVal;
    return Ts;
  }

  if (!hasRadiation) return thomasSolve();

  // Picard iteration for radiation BCs — linearise around T_ref, iterate to convergence
  let Ts = T ? T.slice() : new Float64Array(N).fill(T0);
  for (let iter = 0; iter < 60; iter++) {
    if (bcLType === 'radiation') radLinL(Ts[0]);
    if (bcRType === 'radiation') radLinR(Ts[N-1]);
    const Tnew = thomasSolve();
    if (!Tnew) return null;
    // Check convergence: max change < 0.001 °C
    let maxDiff = 0;
    for (let i = 0; i < N; i++) maxDiff = Math.max(maxDiff, Math.abs(Tnew[i] - Ts[i]));
    Ts = Tnew;
    if (maxDiff < 1e-3) break;
  }
  return Ts;
}

// ── Simulation control ──────────────────────────────────
function setStatus(status, label) {
  elStatusLbl.textContent = label;
  elStatusDot.className = 'dot ' + status;
}

function updateStatusDisplay() {
  elSimTime.textContent = simTime.toFixed(4) + ' s';
  elStep.textContent    = step.toLocaleString();
  elCoordDisp.textContent = coordLabel();
  updateStabDisplay();
  updateTauDisplay();
}

function advance(dt) {
  timeStep(dt);
  simTime += dt;
  step++;
  // updateStatusDisplay is intentionally NOT called here — it's called once per frame
}

function rafLoop(ts) {
  if (!running) return;
  if (paused) { lastTs = null; rafId = requestAnimationFrame(rafLoop); return; }
  if (!lastTs) { lastTs = ts; rafId = requestAnimationFrame(rafLoop); return; }
  lastTs = ts;

  if (simTime >= tTotal) { finish(); return; }

  const dtE = effectiveDt();
  // Run as many steps as possible within a 12 ms wall-clock budget per frame.
  // This lets simple PDEs complete in a handful of frames instead of thousands.
  const expMode = elExportMode.value;
  const itv = expMode === 'interval' ? Math.max(1e-9, parseFloat(elExportItv.value) || 1) : 0;

  const frameStart = performance.now();
  let batchCount = 0;
  while (simTime < tTotal) {
    const use = Math.min(dtE, tTotal - simTime);
    if (use <= 0) break;
    advance(use);
    batchCount++;
    // Capture inside batch so no steps are skipped regardless of frame budget
    if (expMode === 'frames') {
      csvCaptureSnapshot();
    } else if (expMode === 'interval' && simTime >= csvNextTime) {
      csvCaptureSnapshot();
      csvNextTime = (Math.floor(simTime / itv) + 1) * itv;
    }
    if (batchCount % 200 === 0 && performance.now() - frameStart > 12) break;
  }

  updateStatusDisplay(); // once per frame, not per step
  drawPlot();            // sets plotYMin/plotYMax, draws temperature + flux
  hmAppendRow();         // snapshot current T into Hovmöller buffer
  drawHovmoller();
  if (simTime >= tTotal) { finish(); return; }
  rafId = requestAnimationFrame(rafLoop);
}

function finish() {
  running = false;
  elBtnRun.textContent = '▶ Run';
  elBtnPause.disabled  = true;
  setStatus('stopped', 'Complete');
  drawPlot();
}

function startSim() {
  if (running && !paused) return;
  if (paused) {
    paused = false;
    elBtnPause.textContent = '⏸ Pause';
    setStatus('running', 'Running');
    lastTs = null;
    if (!rafId) rafId = requestAnimationFrame(rafLoop);
    return;
  }
  readUI(); enforceBCs(); buildGrid(); initT(); updateDtDisplay();
  running = true; paused = false; simTime = 0; step = 0;
  showSS = false; Tss = null;
  hmInit(); csvResetBuffer();
  elBtnRun.textContent = '⟳ Restart';
  elBtnPause.disabled  = false;
  elBtnPause.textContent = '⏸ Pause';
  setStatus('running', 'Running');
  updateStatusDisplay();
  lastTs = null;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(rafLoop);
  drawPlot();
}

function pauseSim() {
  if (!running) return;
  paused = !paused;
  if (paused) { elBtnPause.textContent = '▶ Resume'; setStatus('stopped', 'Paused'); }
  else { elBtnPause.textContent = '⏸ Pause'; setStatus('running', 'Running'); lastTs = null; }
}

function resetSim() {
  running = false; paused = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  yMinOvr = null; yMaxOvr = null;
  readUI(); enforceBCs(); buildGrid(); initT(); updateDtDisplay();
  showSS = false; Tss = null;
  hmInit(); csvResetBuffer();
  elBtnRun.textContent = '▶ Run';
  elBtnPause.disabled  = true;
  elBtnPause.textContent = '⏸ Pause';
  setStatus('stopped', 'Idle');
  updateStatusDisplay();
  lastTs = null;
  drawPlot();
}

function showSSOverlay() {
  readUI(); enforceBCs(); buildGrid();
  if (!T) { initT(); }
  Tss = solveSS();
  if (!Tss) { clearSSOverlay(); return; } // singular (pure Neumann — no unique SS)
  showSS = true;
  elBtnSS.classList.add('active');
  drawPlot();
}

function clearSSOverlay() {
  showSS = false; Tss = null;
  elBtnSS.classList.remove('active');
  drawPlot();
}

// ── Canvas drawing ──────────────────────────────────────
function resizeCanvas() {
  const r = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width  = r.width  * dpr;
  canvas.height = r.height * dpr;
  canvas.style.width  = r.width  + 'px';
  canvas.style.height = r.height + 'px';
  ctx.setTransform(1,0,0,1,0,0);
  ctx.scale(dpr, dpr);
}

function drawPlot() {
  resizeCanvas();
  const W = canvas.width  / (window.devicePixelRatio||1);
  const H = canvas.height / (window.devicePixelRatio||1);
  const margin = { top:36, right:50, bottom:52, left:70 };
  const pw = W - margin.left - margin.right;
  const ph = H - margin.top  - margin.bottom;
  if (pw <= 0 || ph <= 0) return;

  // Theme-aware color palette
  const isDark = document.body.classList.contains('dark-mode');
  const clr = isDark ? {
    bg:      '#090e1a',
    plotBg:  '#0b1120',
    grid:    '#161f2e',
    axis:    '#2d3e55',
    label:   '#7a90ae',
    title:   '#c8d6e8',
    t0lbl:   '#4a6070',
    dotFill: '#0b1120'
  } : {
    bg:      '#f0f2f7',
    plotBg:  '#ffffff',
    grid:    '#e4e8f0',
    axis:    '#c5cad8',
    label:   '#4a5568',
    title:   '#1a202c',
    t0lbl:   '#718096',
    dotFill: '#ffffff'
  };

  // Background
  ctx.fillStyle = clr.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = clr.plotBg;
  ctx.fillRect(margin.left, margin.top, pw, ph);

  // Data bounds
  const curT = T || new Float64Array(N).fill(T0);
  let tMin = Infinity, tMax = -Infinity;
  for (let v of curT) { if (v < tMin) tMin=v; if (v > tMax) tMax=v; }
  if (showSS && Tss) for (let v of Tss) { if (v < tMin) tMin=v; if (v > tMax) tMax=v; }
  if (!isFinite(tMin)) { tMin = 200; tMax = 500; }
  const tRange = tMax - tMin;
  const pad    = tRange * 0.15 || 20;
  const autoYMin = tMin - pad, autoYMax = tMax + pad;
  const yMin = yMinOvr !== null ? yMinOvr : autoYMin;
  const yMax = yMaxOvr !== null ? yMaxOvr : autoYMax;
  plotYMin = yMin; plotYMax = yMax;
  const xMin = grid ? grid[0] : 0, xMax = L;
  const toX = x => margin.left + (x - xMin)/(xMax - xMin)*pw;
  const toY = y => margin.top  + ph - (y - yMin)/(yMax - yMin)*ph;

  // Grid lines
  ctx.strokeStyle = clr.grid; ctx.lineWidth = 0.8;
  for (let i=0; i<=6; i++) {
    const yv = yMin+(yMax-yMin)*i/6;
    ctx.beginPath(); ctx.moveTo(margin.left, toY(yv)); ctx.lineTo(margin.left+pw, toY(yv)); ctx.stroke();
  }
  for (let i=0; i<=8; i++) {
    const xv = xMin+(xMax-xMin)*i/8;
    ctx.beginPath(); ctx.moveTo(toX(xv), margin.top); ctx.lineTo(toX(xv), margin.top+ph); ctx.stroke();
  }

  // Axes border
  ctx.strokeStyle = clr.axis; ctx.lineWidth = 1.5;
  ctx.strokeRect(margin.left, margin.top, pw, ph);

  // Y labels
  ctx.fillStyle = clr.label; ctx.font = '11px "DM Mono", monospace';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let i=0; i<=6; i++) {
    const yv = yMin+(yMax-yMin)*i/6;
    ctx.fillText(yv.toFixed(0), margin.left-10, toY(yv));
  }
  ctx.save(); ctx.translate(14, margin.top+ph/2); ctx.rotate(-Math.PI/2);
  ctx.textAlign = 'center'; ctx.fillText('Temperature (°C)', 0, 0); ctx.restore();

  // X labels
  const xLbl = coordSys==='cylindrical'&&cylMode==='axial' ? 'z (mm)'
              : coordSys==='cartesian' ? 'x (mm)' : 'r (mm)';
  ctx.fillStyle = clr.label; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let i=0; i<=8; i++) {
    const xv = xMin+(xMax-xMin)*i/8;
    ctx.fillText(xv.toPrecision(3), toX(xv), margin.top+ph+8);
  }
  ctx.fillText(xLbl, margin.left+pw/2, margin.top+ph+32);

  // Title
  ctx.fillStyle = clr.title; ctx.font = 'bold 12px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText(`Temperature Profile — ${coordLabel()}  (t = ${simTime.toFixed(4)} s)`, margin.left+pw/2, margin.top-26);

  // Steady-state overlay
  if (showSS && Tss) {
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.setLineDash([8,4]);
    ctx.beginPath();
    for (let i=0; i<Tss.length; i++) {
      const px=toX(grid[i]), py=toY(Tss[i]);
      i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py);
    }
    ctx.stroke(); ctx.setLineDash([]);
  }

  // Current temperature — gradient fill + line
  if (curT.length > 1) {
    const grad = ctx.createLinearGradient(0, margin.top, 0, margin.top+ph);
    grad.addColorStop(0,   'rgba(239,68,68,0.30)');
    grad.addColorStop(0.5, 'rgba(249,115,22,0.15)');
    grad.addColorStop(1,   'rgba(11,122,110,0.20)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    for (let i=0; i<curT.length; i++) {
      const px=toX(grid[i]), py=toY(curT[i]);
      i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py);
    }
    ctx.lineTo(toX(grid[curT.length-1]), toY(yMin));
    ctx.lineTo(toX(grid[0]), toY(yMin));
    ctx.closePath(); ctx.fill();

    ctx.strokeStyle = '#e85555'; ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(232,85,85,0.45)'; ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let i=0; i<curT.length; i++) {
      const px=toX(grid[i]), py=toY(curT[i]);
      i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py);
    }
    ctx.stroke(); ctx.shadowBlur = 0;
  }

  // Initial-temperature reference line
  if (step > 0) {
    ctx.strokeStyle = clr.axis; ctx.lineWidth = 1; ctx.setLineDash([4,6]);
    const iy = toY(T0);
    ctx.beginPath(); ctx.moveTo(margin.left,iy); ctx.lineTo(margin.left+pw,iy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle=clr.t0lbl; ctx.textAlign='left'; ctx.textBaseline='bottom'; ctx.font='10px "DM Mono",monospace';
    ctx.fillText('T₀', margin.left+pw+4, iy+3);
  }

  // Endpoint circles
  if (curT.length > 0) {
    const drawDot = (x, y, col) => {
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI*2);
      ctx.fillStyle = clr.dotFill; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
    };
    drawDot(toX(grid[0]), toY(curT[0]), '#e85555');
    drawDot(toX(grid[N-1]), toY(curT[N-1]), '#0b7a6e');
  }

  // Legend — top right
  const rx = W - margin.right - 8, ly = margin.top + 10;
  ctx.font = '10px "DM Mono", monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const lbl1 = 'Current T(t)';
  ctx.fillStyle = clr.title; ctx.fillText(lbl1, rx, ly);
  ctx.fillStyle = '#e85555'; ctx.fillRect(rx - ctx.measureText(lbl1).width - 22, ly - 1.5, 16, 3);
  if (showSS && Tss) {
    const lbl2 = 'Steady State';
    ctx.fillStyle = clr.title; ctx.fillText(lbl2, rx, ly + 16);
    const tw2 = ctx.measureText(lbl2).width;
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.setLineDash([6,3]);
    ctx.beginPath(); ctx.moveTo(rx - tw2 - 22, ly + 16); ctx.lineTo(rx - tw2 - 6, ly + 16); ctx.stroke();
    ctx.setLineDash([]);
  }

  drawFluxPlot();
  if (!running) drawHovmoller(); // redraw diagram on static updates; rafLoop handles running case
}

// ── Heat flux computation & plot ──────────────────────────
function computeFlux(Tarr) {
  if (!Tarr || !grid || dx <= 0) return null;
  const n = Tarr.length;
  const Q = new Float64Array(n);
  for (let i = 1; i < n-1; i++) {
    Q[i] = -kCond * (Tarr[i+1] - Tarr[i-1]) / (2*dx);
  }
  // Left boundary
  if (needsSymmetry()) {
    Q[0] = 0; // dT/dr = 0 at r = 0
  } else if (bcLType === 'neumann') {
    Q[0] = bcLVal; // exact BC: flux into domain in +x/+r direction
  } else if (bcLType === 'robin') {
    Q[0] = bcLVal * (bcLTinf - Tarr[0]);
  } else if (bcLType === 'radiation') {
    const TK = Tarr[0] + 273.15, T8K = bcLTinf + 273.15;
    Q[0] = bcLVal * SIGMA_SB * (T8K**4 - TK**4); // εσ(T∞⁴−T⁴), into domain
  } else {
    Q[0] = -kCond * (Tarr[1] - Tarr[0]) / dx;
  }
  // Right boundary
  if (bcRType === 'neumann') {
    Q[n-1] = bcRVal;
  } else if (bcRType === 'robin') {
    Q[n-1] = bcRVal * (Tarr[n-1] - bcRTinf);
  } else if (bcRType === 'radiation') {
    const TK = Tarr[n-1] + 273.15, T8K = bcRTinf + 273.15;
    Q[n-1] = bcRVal * SIGMA_SB * (TK**4 - T8K**4); // εσ(T⁴−T∞⁴), out of domain
  } else {
    Q[n-1] = -kCond * (Tarr[n-1] - Tarr[n-2]) / dx;
  }
  return Q;
}

// ── Hovmöller (space-time) diagram ───────────────────────
function hmColor(f) {
  // Sequential: blue(0) → cyan(0.25) → yellow(0.75) → red(1)
  f = Math.max(0, Math.min(1, f));
  let r, g, b;
  if (f < 0.25) {
    const t = f / 0.25;
    r = 0; g = Math.round(t * 255); b = 255;
  } else if (f < 0.5) {
    const t = (f - 0.25) / 0.25;
    r = 0; g = 255; b = Math.round((1 - t) * 255);
  } else if (f < 0.75) {
    const t = (f - 0.5) / 0.25;
    r = Math.round(t * 255); g = 255; b = 0;
  } else {
    const t = (f - 0.75) / 0.25;
    r = 255; g = Math.round((1 - t) * 255); b = 0;
  }
  return [r, g, b];
}

function hmInit() {
  hmBuf = new ImageData(HM_W, HM_H);
  for (let i = 0; i < HM_W * HM_H * 4; i += 4) {
    hmBuf.data[i] = 15; hmBuf.data[i+1] = 17; hmBuf.data[i+2] = 32; hmBuf.data[i+3] = 255;
  }
  hmRaw = new Float32Array(HM_W * HM_H).fill(NaN);
  hmGlobalMin = Infinity; hmGlobalMax = -Infinity;
  hmNeedsFullRefresh = false;
  hmFilledRows = 0;
  hmLastRow = HM_H - 1;
  hmTimes = new Float64Array(HM_H);
  hmPrevT = null;
}

function hmRefreshBuf() {
  if (!hmBuf || !hmRaw || hmGlobalMin > hmGlobalMax) return;
  const data  = hmBuf.data;
  const range = hmGlobalMax - hmGlobalMin || 1;
  const firstRow = HM_H - hmFilledRows;
  for (let i = 0; i < HM_W * HM_H * 4; i += 4) {
    data[i] = 15; data[i+1] = 17; data[i+2] = 32; data[i+3] = 255;
  }
  for (let row = HM_H - 1; row >= firstRow; row--) {
    for (let px = 0; px < HM_W; px++) {
      const tVal = hmRaw[row * HM_W + px];
      if (isNaN(tVal)) continue;
      const f = Math.max(0, Math.min(1, (tVal - hmGlobalMin) / range));
      const [r, g, b] = hmColor(f);
      const idx = (row * HM_W + px) * 4;
      data[idx] = r; data[idx+1] = g; data[idx+2] = b; data[idx+3] = 255;
    }
  }
}

function hmAppendRow() {
  if (!T || !grid || !hmBuf || !hmRaw || tTotal <= 0) return;
  const n = T.length;

  const tFrac  = Math.min(1, simTime / tTotal);
  const rowIdx = Math.round((1 - tFrac) * (HM_H - 1));

  const startRow = hmFilledRows === 0 ? HM_H - 1 : Math.min(HM_H - 1, hmLastRow);
  const endRow   = rowIdx;
  const span     = startRow - endRow;

  // Pass 1: compute interpolated tVal, store to hmRaw, expand global scale
  const prevMin = hmGlobalMin, prevMax = hmGlobalMax;
  for (let row = startRow; row >= endRow; row--) {
    const alpha = (span > 0 && hmPrevT) ? (startRow - row) / span : 1;
    for (let px = 0; px < HM_W; px++) {
      const ni = (px / (HM_W - 1)) * (n - 1);
      const lo = Math.floor(ni), hi = Math.min(lo + 1, n - 1);
      const xf = ni - lo;
      const tCurr = T[lo] * (1 - xf) + T[hi] * xf;
      const tVal  = (hmPrevT && span > 0)
        ? (hmPrevT[lo] * (1 - xf) + hmPrevT[hi] * xf) * (1 - alpha) + tCurr * alpha
        : tCurr;
      hmRaw[row * HM_W + px] = tVal;
      if (tVal < hmGlobalMin) hmGlobalMin = tVal;
      if (tVal > hmGlobalMax) hmGlobalMax = tVal;
    }
  }

  if (hmGlobalMin < prevMin || hmGlobalMax > prevMax) {
    // Scale expanded — full recolor deferred to next drawHovmoller call
    hmNeedsFullRefresh = true;
  } else {
    // Fast path: paint only the new rows
    const range = hmGlobalMax - hmGlobalMin || 1;
    const data  = hmBuf.data;
    for (let row = startRow; row >= endRow; row--) {
      for (let px = 0; px < HM_W; px++) {
        const tVal = hmRaw[row * HM_W + px];
        const f = Math.max(0, Math.min(1, (tVal - hmGlobalMin) / range));
        const [r, g, b] = hmColor(f);
        const idx = (row * HM_W + px) * 4;
        data[idx] = r; data[idx+1] = g; data[idx+2] = b; data[idx+3] = 255;
      }
    }
  }

  hmPrevT   = T.slice();
  hmLastRow = rowIdx;
  if (hmFilledRows < HM_H) hmFilledRows = HM_H - rowIdx;
}

function drawHovmoller() {
  const rect = hmWrap.getBoundingClientRect();
  const dpr  = window.devicePixelRatio || 1;
  hmCanvas.width  = rect.width  * dpr;
  hmCanvas.height = rect.height * dpr;
  hmCanvas.style.width  = rect.width  + 'px';
  hmCanvas.style.height = rect.height + 'px';
  hmCtx.setTransform(1, 0, 0, 1, 0, 0);
  hmCtx.scale(dpr, dpr);

  const W = rect.width, H = rect.height;
  const CBAR_W = 52;  // colorbar width including label
  const margin = { top: 22, right: CBAR_W + 10, bottom: 36, left: 70 };
  const pw = W - margin.left - margin.right;
  const ph = H - margin.top  - margin.bottom;
  if (pw <= 0 || ph <= 0) return;

  const isDark = document.body.classList.contains('dark-mode');
  const clr = isDark ? {
    bg:'#090e1a', plotBg:'#0b1120', grid:'#161f2e',
    axis:'#2d3e55', label:'#7a90ae', title:'#c8d6e8'
  } : {
    bg:'#f0f2f7', plotBg:'#ffffff', grid:'#e4e8f0',
    axis:'#c5cad8', label:'#4a5568', title:'#1a202c'
  };

  hmCtx.fillStyle = clr.bg;
  hmCtx.fillRect(0, 0, W, H);

  if (!hmRaw || hmFilledRows === 0) {
    // Not started — placeholder
    hmCtx.fillStyle = clr.plotBg;
    hmCtx.fillRect(margin.left, margin.top, pw, ph);
    hmCtx.fillStyle = clr.label;
    hmCtx.font = '11px "DM Mono", monospace';
    hmCtx.textAlign = 'center'; hmCtx.textBaseline = 'middle';
    hmCtx.fillText('Run simulation to populate space–time diagram', margin.left + pw/2, margin.top + ph/2);
    drawColourbar(margin, pw, ph, clr, W, H);
    drawHmAxes(margin, pw, ph, clr);
    return;
  }

  // Draw the full buffer: top=tTotal (dark until reached), bottom=t=0
  if (hmNeedsFullRefresh) { hmRefreshBuf(); hmNeedsFullRefresh = false; }
  const offsc = new OffscreenCanvas(HM_W, HM_H);
  const offCtx = offsc.getContext('2d');
  offCtx.putImageData(hmBuf, 0, 0);
  hmCtx.imageSmoothingEnabled = true;
  hmCtx.drawImage(offsc, 0, 0, HM_W, HM_H, margin.left, margin.top, pw, ph);

  drawColourbar(margin, pw, ph, clr, W, H);
  drawHmAxes(margin, pw, ph, clr);
}

function drawColourbar(margin, pw, ph, clr, W, H) {
  const cx = margin.left + pw + 8;
  const cy = margin.top;
  const cw = 14, ch = ph;

  // Gradient bar (bottom = cold, top = hot — oldest time is top)
  // Actually: top of diagram = oldest (cooler or hotter depending on config)
  // The colorbar maps temperature: bottom cold → top hot
  const grad = hmCtx.createLinearGradient(cx, cy + ch, cx, cy);
  grad.addColorStop(0,    '#0000ff'); // cold (blue)
  grad.addColorStop(0.25, '#00ffff'); // cyan
  grad.addColorStop(0.75, '#ffff00'); // yellow
  grad.addColorStop(1,    '#ff0000'); // hot (red)
  hmCtx.fillStyle = grad;
  hmCtx.fillRect(cx, cy, cw, ch);

  // Colorbar border
  hmCtx.strokeStyle = clr.axis; hmCtx.lineWidth = 0.8;
  hmCtx.strokeRect(cx, cy, cw, ch);

  // Tick labels
  hmCtx.fillStyle = clr.label;
  hmCtx.font = '9px "DM Mono", monospace';
  hmCtx.textAlign = 'left'; hmCtx.textBaseline = 'middle';
  const cbMin  = isFinite(hmGlobalMin) ? hmGlobalMin : 0;
  const cbMax  = isFinite(hmGlobalMax) ? hmGlobalMax : 1;
  const range  = cbMax - cbMin || 1;
  for (let i = 0; i <= 4; i++) {
    const f = i / 4;
    const tVal = cbMin + f * range;
    const y = cy + ch - f * ch;
    const lbl = Math.abs(tVal) < 1e-9 ? '0' : Math.abs(tVal) < 0.01 || Math.abs(tVal) >= 10000
      ? tVal.toExponential(1) : parseFloat(tVal.toPrecision(3)).toString();
    hmCtx.fillText(lbl, cx + cw + 3, y);
  }

  // Colorbar unit label
  hmCtx.save();
  hmCtx.translate(W - 8, cy + ch / 2);
  hmCtx.rotate(-Math.PI / 2);
  hmCtx.textAlign = 'center'; hmCtx.textBaseline = 'middle';
  hmCtx.font = '9px "DM Mono", monospace';
  hmCtx.fillText('T (°C)', 0, 0);
  hmCtx.restore();
}

function drawHmAxes(margin, pw, ph, clr) {
  if (!grid) return;
  const xMin = grid[0], xMax = L;
  const xLbl = coordSys==='cylindrical'&&cylMode==='axial' ? 'z (mm)'
              : coordSys==='cartesian' ? 'x (mm)' : 'r (mm)';

  // Border
  hmCtx.strokeStyle = clr.axis; hmCtx.lineWidth = 1.2;
  hmCtx.strokeRect(margin.left, margin.top, pw, ph);

  hmCtx.fillStyle = clr.label;
  hmCtx.font = '10px "DM Mono", monospace';

  // X-axis
  hmCtx.textAlign = 'center'; hmCtx.textBaseline = 'top';
  for (let i = 0; i <= 6; i++) {
    const xv = xMin + (xMax - xMin) * i / 6;
    const px = margin.left + (xv - xMin) / (xMax - xMin) * pw;
    hmCtx.fillText(xv.toPrecision(3), px, margin.top + ph + 4);
  }
  hmCtx.fillText(xLbl, margin.left + pw / 2, margin.top + ph + 18);

  // Y-axis: fixed scale — bottom=0 s, top=tTotal s
  hmCtx.textAlign = 'right'; hmCtx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const f = i / 4; // 0=top (tTotal), 1=bottom (0 s)
    const tLabel = tTotal * (1 - f);
    const py = margin.top + f * ph;
    const lbl = Math.abs(tLabel) < 1e-9 ? '0'
      : tLabel < 0.01 ? tLabel.toExponential(1) : parseFloat(tLabel.toPrecision(3)).toString();
    hmCtx.fillText(lbl, margin.left - 6, py);
  }

  // Y-axis title
  hmCtx.save();
  hmCtx.translate(14, margin.top + ph / 2);
  hmCtx.rotate(-Math.PI / 2);
  hmCtx.textAlign = 'center'; hmCtx.textBaseline = 'middle';
  hmCtx.fillText('t (s)', 0, 0);
  hmCtx.restore();

  // Title
  hmCtx.fillStyle = clr.title;
  hmCtx.font = '11px "DM Sans", sans-serif';
  hmCtx.textAlign = 'center'; hmCtx.textBaseline = 'top';
  hmCtx.fillText('Space–Time Temperature Map  T(x, t)', margin.left + pw / 2, 4);
}

function drawFluxPlot() {
  const rect = fluxWrap.getBoundingClientRect();
  const dpr  = window.devicePixelRatio || 1;
  fluxCanvas.width  = rect.width  * dpr;
  fluxCanvas.height = rect.height * dpr;
  fluxCanvas.style.width  = rect.width  + 'px';
  fluxCanvas.style.height = rect.height + 'px';
  fluxCtx.setTransform(1,0,0,1,0,0);
  fluxCtx.scale(dpr, dpr);

  const W = rect.width, H = rect.height;
  const margin = { top:24, right:50, bottom:44, left:70 };
  const pw = W - margin.left - margin.right;
  const ph = H - margin.top  - margin.bottom;
  if (pw <= 0 || ph <= 0) return;

  const isDark = document.body.classList.contains('dark-mode');
  const clr = isDark ? {
    bg:'#090e1a', plotBg:'#0b1120', grid:'#161f2e',
    axis:'#2d3e55', label:'#7a90ae', title:'#c8d6e8'
  } : {
    bg:'#f0f2f7', plotBg:'#ffffff', grid:'#e4e8f0',
    axis:'#c5cad8', label:'#4a5568', title:'#1a202c'
  };

  fluxCtx.fillStyle = clr.bg;
  fluxCtx.fillRect(0, 0, W, H);
  fluxCtx.fillStyle = clr.plotBg;
  fluxCtx.fillRect(margin.left, margin.top, pw, ph);

  // Compute flux arrays
  const curT = T || new Float64Array(N).fill(T0);
  const Q   = computeFlux(curT);
  if (!Q) return;
  const Qss = showSS && Tss ? computeFlux(Tss) : null;

  // Y bounds — always include q = 0
  let qMin = 0, qMax = 0;
  for (let v of Q) { if (v < qMin) qMin=v; if (v > qMax) qMax=v; }
  if (Qss) for (let v of Qss) { if (v < qMin) qMin=v; if (v > qMax) qMax=v; }
  const qRange = qMax - qMin;
  const qPad   = qRange * 0.18 || 0.5;
  const yMin = qMin - qPad, yMax = qMax + qPad;

  const xMin = grid ? grid[0] : 0, xMax = L;
  const toX = x => margin.left + (x - xMin) / (xMax - xMin) * pw;
  const toY = y => margin.top  + ph - (y - yMin) / (yMax - yMin) * ph;

  // Grid lines
  fluxCtx.strokeStyle = clr.grid; fluxCtx.lineWidth = 0.8;
  for (let i = 0; i <= 4; i++) {
    const yv = yMin + (yMax-yMin)*i/4;
    fluxCtx.beginPath(); fluxCtx.moveTo(margin.left, toY(yv)); fluxCtx.lineTo(margin.left+pw, toY(yv)); fluxCtx.stroke();
  }
  for (let i = 0; i <= 8; i++) {
    const xv = xMin + (xMax-xMin)*i/8;
    fluxCtx.beginPath(); fluxCtx.moveTo(toX(xv), margin.top); fluxCtx.lineTo(toX(xv), margin.top+ph); fluxCtx.stroke();
  }

  // Zero-flux reference line
  const zy = toY(0);
  if (zy >= margin.top && zy <= margin.top + ph) {
    fluxCtx.strokeStyle = clr.axis; fluxCtx.lineWidth = 1.2;
    fluxCtx.beginPath(); fluxCtx.moveTo(margin.left, zy); fluxCtx.lineTo(margin.left+pw, zy); fluxCtx.stroke();
  }

  // Axes border
  fluxCtx.strokeStyle = clr.axis; fluxCtx.lineWidth = 1.5;
  fluxCtx.strokeRect(margin.left, margin.top, pw, ph);

  // Y-axis labels
  fluxCtx.fillStyle = clr.label; fluxCtx.font = '11px "DM Mono", monospace';
  fluxCtx.textAlign = 'right'; fluxCtx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const yv = yMin + (yMax-yMin)*i/4;
    const abs = Math.abs(yv);
    const lbl = abs < 1e-9 ? '0' : abs < 0.001 || abs >= 1000 ? yv.toExponential(2) : parseFloat(yv.toPrecision(3)).toString();
    fluxCtx.fillText(lbl, margin.left-8, toY(yv));
  }
  // Y-axis title
  const yTitle = isRadialGeom() ? 'qᵣ  (W mm⁻²)' : 'q  (W mm⁻²)';
  fluxCtx.save(); fluxCtx.translate(14, margin.top+ph/2); fluxCtx.rotate(-Math.PI/2);
  fluxCtx.textAlign = 'center'; fluxCtx.fillText(yTitle, 0, 0); fluxCtx.restore();

  // X-axis labels
  const xLbl = coordSys==='cylindrical'&&cylMode==='axial' ? 'z (mm)'
              : coordSys==='cartesian' ? 'x (mm)' : 'r (mm)';
  fluxCtx.fillStyle = clr.label; fluxCtx.textAlign = 'center'; fluxCtx.textBaseline = 'top';
  for (let i = 0; i <= 8; i++) {
    const xv = xMin + (xMax-xMin)*i/8;
    fluxCtx.fillText(xv.toPrecision(3), toX(xv), margin.top+ph+6);
  }
  fluxCtx.fillText(xLbl, margin.left+pw/2, margin.top+ph+28);

  // SS flux overlay (gold dashed)
  if (Qss) {
    fluxCtx.strokeStyle = '#f59e0b'; fluxCtx.lineWidth = 2; fluxCtx.setLineDash([8,4]);
    fluxCtx.beginPath();
    for (let i = 0; i < Qss.length; i++) {
      const px = toX(grid[i]), py = toY(Qss[i]);
      i === 0 ? fluxCtx.moveTo(px, py) : fluxCtx.lineTo(px, py);
    }
    fluxCtx.stroke(); fluxCtx.setLineDash([]);
  }

  // Current flux line (blue)
  fluxCtx.strokeStyle = '#3b82f6'; fluxCtx.lineWidth = 2;
  fluxCtx.shadowColor  = 'rgba(59,130,246,0.40)'; fluxCtx.shadowBlur = 5;
  fluxCtx.beginPath();
  for (let i = 0; i < Q.length; i++) {
    const px = toX(grid[i]), py = toY(Q[i]);
    i === 0 ? fluxCtx.moveTo(px, py) : fluxCtx.lineTo(px, py);
  }
  fluxCtx.stroke(); fluxCtx.shadowBlur = 0;

  // Legend — top right
  const frx = W - margin.right - 8, fly = margin.top + 8;
  fluxCtx.font = '10px "DM Mono", monospace'; fluxCtx.textAlign = 'right'; fluxCtx.textBaseline = 'middle';
  const flbl1 = 'Heat Flux';
  fluxCtx.fillStyle = clr.title; fluxCtx.fillText(flbl1, frx, fly);
  fluxCtx.fillStyle = '#3b82f6'; fluxCtx.fillRect(frx - fluxCtx.measureText(flbl1).width - 22, fly - 1.5, 16, 3);
  if (Qss) {
    const flbl2 = 'SS Flux';
    fluxCtx.fillStyle = clr.title; fluxCtx.fillText(flbl2, frx, fly + 14);
    const ftw = fluxCtx.measureText(flbl2).width;
    fluxCtx.strokeStyle = '#f59e0b'; fluxCtx.lineWidth = 2; fluxCtx.setLineDash([6,3]);
    fluxCtx.beginPath(); fluxCtx.moveTo(frx - ftw - 22, fly + 14); fluxCtx.lineTo(frx - ftw - 6, fly + 14); fluxCtx.stroke();
    fluxCtx.setLineDash([]);
  }
}

// ── CSV export ───────────────────────────────────────────
function csvMetaHeader() {
  const ts = new Date().toISOString().replace('T',' ').slice(0,19);
  let m = `# 1D Energy Transport Simulator — exported ${ts}\n`;
  m += `# Coordinate: ${coordLabel()}`;
  if (isRadialGeom()) m += `, ${radialMode} mode`;
  m += `\n# Total time: ${tTotal} s\n`;
  m += `# alpha=${alpha} mm2/s  k=${kCond} W/mm/C  S=${srcS} C/s\n`;
  m += `# Left BC: ${bcLType} val=${bcLVal}`;
  if (bcLType === 'robin' || bcLType === 'radiation') m += ` Tinf=${bcLTinf}`;
  m += `\n# Right BC: ${bcRType} val=${bcRVal}`;
  if (bcRType === 'robin' || bcRType === 'radiation') m += ` Tinf=${bcRTinf}`;
  m += '\n';
  return m;
}

function getSpatialIndices() {
  if (!grid) return [];
  const dxExp = parseFloat(elExportDx.value) || 0;
  if (dxExp <= 0) return Array.from({length: N}, (_, i) => i);
  const indices = [];
  const x0 = grid[0], xMax = grid[N - 1];
  let k = 0;
  while (x0 + k * dxExp <= xMax + 1e-10) {
    const target = x0 + k * dxExp;
    let best = 0, bestDist = Math.abs(grid[0] - target);
    for (let i = 1; i < N; i++) {
      const d = Math.abs(grid[i] - target);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    if (indices.length === 0 || indices[indices.length - 1] !== best) indices.push(best);
    k++;
  }
  return indices;
}

function csvCaptureSnapshot() {
  if (!T || !grid) return;
  csvBuffer.push({ t: simTime, T: T.slice(), Q: computeFlux(T) });
  updateExportCount();
}

function updateExportCount() {
  const mode = elExportMode.value;
  const xn = getSpatialIndices().length;
  const fmtSize = bytes => {
    const kb = bytes / 1024;
    return kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb.toFixed(0)} KB`;
  };
  if (mode === 'current') {
    elExportCount.textContent = `1 row × ${xn} nodes (~${fmtSize(xn * 2 * 8)}) on click.`;
  } else if (csvBuffer.length === 0) {
    // Pre-run estimates
    if (mode === 'frames') {
      const estSteps = Math.round(tTotal / effectiveDt());
      elExportCount.textContent = `~${estSteps} rows × ${xn} nodes (~${fmtSize(estSteps * xn * 2 * 8)}) est.`;
    } else {
      const itv = Math.max(1e-9, parseFloat(elExportItv.value) || 1);
      const estSnaps = Math.max(1, Math.round(tTotal / itv));
      elExportCount.textContent = `~${estSnaps} rows × ${xn} nodes (~${fmtSize(estSnaps * xn * 2 * 8)}) est.`;
    }
  } else {
    const n = csvBuffer.length;
    elExportCount.textContent = `${n} snapshot${n===1?'':'s'} × ${xn} nodes (${fmtSize(n * xn * 2 * 8)} est.)`;
  }
}

function exportCSV() {
  if (!T || !grid) return;
  const mode = elExportMode.value;
  const xLbl = coordSys === 'cylindrical' && cylMode === 'axial' ? 'z_mm'
             : coordSys === 'cartesian' ? 'x_mm' : 'r_mm';
  const meta = csvMetaHeader();

  const xi = getSpatialIndices();

  if (mode === 'current') {
    const Q   = computeFlux(T);
    const Qss = showSS && Tss ? computeFlux(Tss) : null;
    let header = `${xLbl},T_C,q_W_per_mm2`;
    if (Tss) header += ',T_ss_C,q_ss_W_per_mm2';
    header += '\n';
    const rows = [];
    for (const i of xi) {
      let row = `${grid[i].toPrecision(8)},${T[i].toPrecision(8)},${Q[i].toPrecision(8)}`;
      if (Tss) row += `,${Tss[i].toPrecision(8)},${Qss[i].toPrecision(8)}`;
      rows.push(row);
    }
    triggerDownload(meta + header + rows.join('\n') + '\n',
                    `thermal_t${simTime.toPrecision(4)}s.csv`);

  } else {
    if (csvBuffer.length === 0) { updateExportCount(); return; }
    // Wide format: each row = one time point; T_<pos>mm columns then q_<pos>mm columns
    // (T in °C, q in W mm⁻², positions in mm — see file header for full units)
    const xCols = xi.map(i => grid[i].toPrecision(6));
    const tHdr  = xCols.map(x => `T_${x}mm`).join(',');
    const qHdr  = xCols.map(x => `q_${x}mm`).join(',');
    const header = `t_s,${tHdr},${qHdr}\n`;
    const rows = [];
    for (const snap of csvBuffer) {
      const tVals = xi.map(i => snap.T[i].toPrecision(8)).join(',');
      const qVals = xi.map(i => snap.Q[i].toPrecision(8)).join(',');
      rows.push(`${snap.t.toPrecision(8)},${tVals},${qVals}`);
    }
    const label = mode === 'frames' ? 'allsteps' : `every${elExportItv.value}s`;
    triggerDownload(meta + header + rows.join('\n') + '\n',
                    `thermal_${label}_${csvBuffer.length}snaps.csv`);
  }
}

function triggerDownload(text, filename) {
  const blob = new Blob([text], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function csvResetBuffer() {
  csvBuffer = [];
  csvNextTime = 0;
  updateExportCount();
}

// ── Presets ──────────────────────────────────────────────
const PRESETS = {
  hotcold: {
    label: 'Hot / Cold Walls',
    coord: 'cartesian', cylMode: 'radial', radialFill: 'solid', rInner: 10,
    L: 100, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'dirichlet', bcLVal: 100, bcLTinf: 20,
    bcRType: 'dirichlet', bcRVal: 20,  bcRTinf: 20,
    T0: 25, srcS: 0, tTotal: 10, dt: 0.001,
  },
  insulated: {
    label: 'Insulated + Source',
    coord: 'cartesian', cylMode: 'radial', radialFill: 'solid', rInner: 10,
    L: 100, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'neumann', bcLVal: 0,   bcLTinf: 20,
    bcRType: 'neumann', bcRVal: 0,   bcRTinf: 20,
    T0: 25, srcS: 50, tTotal: 5, dt: 0.0005,
  },
  convective: {
    label: 'Convective Cooling',
    coord: 'cartesian', cylMode: 'radial', radialFill: 'solid', rInner: 10,
    L: 100, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'dirichlet', bcLVal: 200, bcLTinf: 20,
    bcRType: 'robin',     bcRVal: 0.005, bcRTinf: 20,
    T0: 200, srcS: 0, tTotal: 20, dt: 0.001,
  },
  cylinder: {
    label: 'Solid Cylinder',
    coord: 'cylindrical', cylMode: 'radial', radialFill: 'solid', rInner: 10,
    L: 50, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'dirichlet', bcLVal: 100, bcLTinf: 20,
    bcRType: 'dirichlet', bcRVal: 20,  bcRTinf: 20,
    T0: 25, srcS: 10, tTotal: 10, dt: 0.0005,
  },
  hollow: {
    label: 'Hollow Cylinder',
    coord: 'cylindrical', cylMode: 'radial', radialFill: 'annular', rInner: 20,
    L: 100, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'dirichlet', bcLVal: 200, bcLTinf: 20,
    bcRType: 'dirichlet', bcRVal: 20,  bcRTinf: 20,
    T0: 100, srcS: 0, tTotal: 10, dt: 0.0005,
  },
  sphere: {
    label: 'Sphere + Convection',
    coord: 'spherical', cylMode: 'radial', radialFill: 'solid', rInner: 10,
    L: 50, N: 51,
    matMode: 'krhocp', k: 0.2, rho: 0.008, cp: 0.5,
    bcLType: 'dirichlet', bcLVal: 100, bcLTinf: 20,
    bcRType: 'robin',     bcRVal: 0.003, bcRTinf: 20,
    T0: 100, srcS: 5, tTotal: 20, dt: 0.0002,
  },
};

function loadPreset(key) {
  const p = PRESETS[key];
  if (!p) return;

  // Stop any running sim
  if (running) { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = null; } }

  // Coordinate system
  elCoord.value = p.coord;
  elCylMode.value = p.cylMode;
  elRadialFill.value = p.radialFill;
  document.getElementById('rInner').value = p.rInner;

  // Domain & grid
  document.getElementById('domainLength').value   = p.L;
  document.getElementById('numGridPoints').value  = p.N;

  // Material
  elMatMode.value = p.matMode;
  document.getElementById('kCond').value  = p.k;
  document.getElementById('rho').value    = p.rho;
  document.getElementById('cp').value     = p.cp;

  // BCs
  document.getElementById('bcLeftType').value  = p.bcLType;
  document.getElementById('bcLeftValue').value = p.bcLVal;
  document.getElementById('bcLeftTinf').value  = p.bcLTinf;
  document.getElementById('bcRightType').value  = p.bcRType;
  document.getElementById('bcRightValue').value = p.bcRVal;
  document.getElementById('bcRightTinf').value  = p.bcRTinf;

  // IC / Source / Time
  elIcType.value = 'uniform';
  document.getElementById('initialTemp').value = p.T0;
  document.getElementById('sourceS').value     = p.srcS;
  document.getElementById('totalTime').value   = p.tTotal;
  document.getElementById('dtInput').value     = p.dt;

  // Re-derive all state from the now-updated inputs
  readUI();
  enforceBCs();
  updateGeomRows();
  updateMatMode();
  updateIcRows();
  updateAlphaComp();
  buildGrid();
  initT();
  hmInit();
  yMinOvr = null; yMaxOvr = null;
  showSS = false; Tss = null;
  elBtnSS.classList.remove('active');
  simTime = 0; step = 0;
  elBtnRun.textContent   = '▶ Run';
  elBtnPause.disabled    = true;
  elBtnPause.textContent = '⏸ Pause';
  elCoordDisp.textContent = coordLabel();
  setStatus('stopped', 'Idle');
  updateDtDisplay();
  updateStatusDisplay();
  drawPlot();
  drawHovmoller();
}

document.querySelectorAll('.btn-preset').forEach(btn => {
  btn.addEventListener('click', () => loadPreset(btn.dataset.preset));
});

// ── Event listeners ─────────────────────────────────────
elBtnRun.addEventListener('click', startSim);
elBtnPause.addEventListener('click', pauseSim);
elBtnReset.addEventListener('click', resetSim);
elBtnSS.addEventListener('click', () => showSS ? clearSSOverlay() : showSSOverlay());
elBtnClearSS.addEventListener('click', clearSSOverlay);
elBtnExport.addEventListener('click', exportCSV);
elExportMode.addEventListener('change', () => {
  elExportItvRow.style.display = elExportMode.value === 'interval' ? '' : 'none';
  updateExportCount();
});
elExportItv.addEventListener('input', updateExportCount);
elExportDx.addEventListener('input', updateExportCount);

function onCoordChange() {
  readUI(); enforceBCs(); updateGeomRows(); buildGrid(); initT();
  hmInit();
  updateDtDisplay(); updateStatusDisplay();
  elCoordDisp.textContent = coordLabel();
  drawPlot(); drawHovmoller();
}
elCoord.addEventListener('change', onCoordChange);
elCylMode.addEventListener('change', onCoordChange);
elRadialFill.addEventListener('change', onCoordChange);
elRInner.addEventListener('input', onCoordChange);

function onGridChange() {
  readUI(); enforceBCs(); buildGrid(); initT();
  hmInit();
  updateDtDisplay(); updateStatusDisplay(); drawPlot(); drawHovmoller();
}
elLength.addEventListener('input', onGridChange);
elNpts.addEventListener('input', onGridChange);

function updateMatMode() {
  const isAlpha = elMatMode.value === 'alpha';
  const needsK  = ['neumann','robin','radiation'].includes(elBcLType.value)
               || ['neumann','robin','radiation'].includes(elBcRType.value);
  document.getElementById('rowAlpha').style.display     = isAlpha ? '' : 'none';
  document.getElementById('rowK').style.display         = (!isAlpha || needsK) ? '' : 'none';
  document.getElementById('rowRho').style.display       = isAlpha ? 'none' : '';
  document.getElementById('rowCp').style.display        = isAlpha ? 'none' : '';
  document.getElementById('rowAlphaComp').style.display = isAlpha ? 'none' : '';
}
elMatMode.addEventListener('change', () => {
  if (elMatMode.value === 'alpha') {
    readUI();
    elAlpha.value = alpha < 0.001 ? alpha.toExponential(4)
                  : alpha < 10000 ? parseFloat(alpha.toPrecision(4)).toString()
                  : alpha.toExponential(4);
  }
  updateMatMode();
  readUI(); updateAlphaComp(); updateDtDisplay();
});

function onMaterialChange() {
  readUI(); updateAlphaComp(); updateDtDisplay();
}
[elAlpha, elK, elRho, elCp].forEach(el => el.addEventListener('input', onMaterialChange));

function onBCChange() {
  readUI(); enforceBCs();
  updateMatMode();
  Tss = null; showSS = false;
  if (!running) { initT(); updateStatusDisplay(); }
  drawPlot();
}
[elBcLType, elBcLVal, elBcRType, elBcRVal].forEach(el => el.addEventListener('change', onBCChange));
[elBcLVal, elBcLTinf, elBcRVal, elBcRTinf].forEach(el => el.addEventListener('input', onBCChange));

elSrcS.addEventListener('input', () => { readUI(); if (!running) { initT(); updateStatusDisplay(); } drawPlot(); });

elT0.addEventListener('input', () => {
  readUI();
  if (!running) { initT(); updateStatusDisplay(); }
  drawPlot();
});

elTtotal.addEventListener('input', () => { readUI(); if (!running) { hmInit(); drawHovmoller(); } });
elDt.addEventListener('input', () => { readUI(); updateDtDisplay(); });

function updateIcRows() {
  const t = elIcType.value;
  document.getElementById('icRowT0').style.display       = t === 'uniform'  ? '' : 'none';
  document.getElementById('icRowTleft').style.display    = (t === 'ramp' || t === 'step') ? '' : 'none';
  document.getElementById('icRowTright').style.display   = (t === 'ramp' || t === 'step') ? '' : 'none';
  document.getElementById('icRowStepPos').style.display  = t === 'step'     ? '' : 'none';
  document.getElementById('icRowGbg').style.display      = t === 'gaussian' ? '' : 'none';
  document.getElementById('icRowGamp').style.display     = t === 'gaussian' ? '' : 'none';
  document.getElementById('icRowGctr').style.display     = t === 'gaussian' ? '' : 'none';
  document.getElementById('icRowGwid').style.display     = t === 'gaussian' ? '' : 'none';
}
elIcType.addEventListener('change', () => {
  updateIcRows(); readUI(); buildGrid(); initT(); hmInit(); drawPlot(); drawHovmoller();
});
// Redraw immediately when any IC parameter changes
['icTleft','icTright','icStepPos','icGbg','icGamp','icGctr','icGwid','initialTemp'].forEach(id => {
  document.getElementById(id).addEventListener('input', () => {
    readUI(); buildGrid(); initT(); hmInit(); drawPlot(); drawHovmoller();
  });
});

// ── Y-axis scroll zoom ────────────────────────────────────
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const dpr  = window.devicePixelRatio || 1;
  const cH   = canvas.height / dpr;
  const mTop = 36, mBot = 52;
  const ph   = cH - mTop - mBot;
  const mouseY = (e.clientY - rect.top) * (cH / rect.height);
  const frac = 1 - Math.max(0, Math.min(1, (mouseY - mTop) / ph));
  const tempAtMouse = plotYMin + frac * (plotYMax - plotYMin);
  const factor = e.deltaY > 0 ? 1.15 : 1/1.15;
  const newRange = (plotYMax - plotYMin) * factor;
  let newYMin = tempAtMouse - frac * newRange;
  let newYMax = newYMin + newRange;
  // Keep boundary nodes on canvas
  if (T && T.length >= 2) {
    const tBndMin = Math.min(T[0], T[N - 1]);
    const tBndMax = Math.max(T[0], T[N - 1]);
    newYMin = Math.min(newYMin, tBndMin);
    newYMax = Math.max(newYMax, tBndMax);
  }
  yMinOvr = newYMin;
  yMaxOvr = newYMax;
  drawPlot();
}, { passive: false });

canvas.addEventListener('dblclick', () => {
  yMinOvr = null; yMaxOvr = null;
  drawPlot();
});

window.addEventListener('resize', () => { drawPlot(); drawHovmoller(); });
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.key === ' ') { e.preventDefault(); (running && !paused) ? pauseSim() : startSim(); }
  else if (e.key === 'r' || e.key === 'R') resetSim();
  else if (e.key === 's' || e.key === 'S') showSS ? clearSSOverlay() : showSSOverlay();
});

// ── Init ─────────────────────────────────────────────────
readUI();
enforceBCs();
updateGeomRows();
updateMatMode();
updateIcRows();
buildGrid();
initT();
hmInit();
updateAlphaComp();
updateDtDisplay();
updateStatusDisplay();
setStatus('stopped', 'Idle');
elCoordDisp.textContent = coordLabel();
updateExportCount();
drawPlot();
drawHovmoller();

})();
