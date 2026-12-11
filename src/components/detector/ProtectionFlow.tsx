"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { LocaleCode } from '@/i18n/messages';
import type { BrowserCloakExecution } from '@/detection/environment-runtime';

import { createNightEarth } from './night-earth';

const GLOBE_WIDTH = 408;
const GLOBE_HEIGHT = 196;
const HOME_ROTATION = -1.85;
const HOME_TILT = 0.54;
const START_ORBIT = 2.84;

function subscribeMotion(listener: () => void) {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  media.addEventListener('change', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    media.removeEventListener('change', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

const canAnimate = () => !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type LatLon = { lat: number; lon: number };

const TIMEZONE_COORDS: Record<string, LatLon> = {
  'America/Los_Angeles': { lat: 34.05, lon: -118.24 },
  'America/New_York': { lat: 40.71, lon: -74.01 },
  'America/Chicago': { lat: 41.88, lon: -87.63 },
  'America/Denver': { lat: 39.74, lon: -104.99 },
  'America/Toronto': { lat: 43.65, lon: -79.38 },
  'America/Vancouver': { lat: 49.28, lon: -123.12 },
  'America/Sao_Paulo': { lat: -23.55, lon: -46.63 },
  'Europe/London': { lat: 51.51, lon: -0.13 },
  'Europe/Frankfurt': { lat: 50.11, lon: 8.68 },
  'Europe/Berlin': { lat: 52.52, lon: 13.4 },
  'Europe/Paris': { lat: 48.86, lon: 2.35 },
  'Europe/Amsterdam': { lat: 52.37, lon: 4.9 },
  'Europe/Dublin': { lat: 53.35, lon: -6.26 },
  'Europe/Zurich': { lat: 47.37, lon: 8.54 },
  'Asia/Tokyo': { lat: 35.68, lon: 139.69 },
  'Asia/Seoul': { lat: 37.57, lon: 126.98 },
  'Asia/Singapore': { lat: 1.35, lon: 103.82 },
  'Asia/Taipei': { lat: 25.03, lon: 121.56 },
  'Asia/Hong_Kong': { lat: 22.32, lon: 114.17 },
  'Asia/Shanghai': { lat: 31.23, lon: 121.47 },
  'Australia/Sydney': { lat: -33.87, lon: 151.21 },
  'Pacific/Auckland': { lat: -36.85, lon: 174.76 },
};

const COUNTRY_COORDS: Record<string, LatLon> = {
  US: { lat: 37.77, lon: -122.42 },
  JP: { lat: 35.68, lon: 139.69 },
  SG: { lat: 1.35, lon: 103.82 },
  GB: { lat: 51.51, lon: -0.13 },
  DE: { lat: 50.11, lon: 8.68 },
  FR: { lat: 48.86, lon: 2.35 },
  NL: { lat: 52.37, lon: 4.9 },
  KR: { lat: 37.57, lon: 126.98 },
  TW: { lat: 25.03, lon: 121.56 },
  CA: { lat: 43.65, lon: -79.38 },
  AU: { lat: -33.87, lon: 151.21 },
  IE: { lat: 53.35, lon: -6.26 },
  CH: { lat: 47.37, lon: 8.54 },
};

function resolveCoords(timezone: string | null, countryCode?: string | null): LatLon {
  if (timezone && TIMEZONE_COORDS[timezone]) return TIMEZONE_COORDS[timezone];
  if (countryCode && COUNTRY_COORDS[countryCode.toUpperCase()]) return COUNTRY_COORDS[countryCode.toUpperCase()];
  return { lat: 34.05, lon: -118.24 };
}

function toUnitXYZ({ lat, lon }: LatLon) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lon + 180) * Math.PI) / 180;
  return {
    x: -Math.sin(phi) * Math.cos(theta),
    y: Math.cos(phi),
    z: Math.sin(phi) * Math.sin(theta),
  };
}

function formatClock(timeZone: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      ...(timeZone ? { timeZone } : {}),
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toLocaleTimeString([], { hour12: false });
  }
}

function formatUtcOffset(timeZone: string | null): string {
  if (!timeZone) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(new Date());
    const offset = parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
    return offset.replace('GMT', 'UTC');
  } catch {
    return '';
  }
}

// A fixed star field stays still when the globe is dragged.
const STARS = Array.from({ length: 64 }, (_, i) => ({
  x: (((i + 13) * 73) % 409) / 409,
  y: (((i + 3) * (i + 27) * 17) % 197) / 197,
  radius: i % 9 === 0 ? 0.95 : 0.45,
}));

type CrabDrawOptions = {
  alpha?: number;
  blink?: boolean;
  armsUp?: number;
  walkPhase?: number;
};

// 纯 Canvas 绘制像素风 Claude 小螃蟹（不引入额外图片依赖，小尺寸下轮廓清晰）
function drawClaudeCrab(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  opts: CrabDrawOptions = {}
) {
  const { alpha = 1, blink = false, armsUp = 0, walkPhase = 0 } = opts;

  ctx.save();
  ctx.globalAlpha = alpha;

  const p = 2.15 * scale;
  const ox = x - 6 * p;
  const oy = y - 3.5 * p;

  const bodyColor = '#f19064';
  const hiColor = '#ffc19b';
  const darkColor = '#b85839';
  const eyeColor = '#1a1614';

  const rect = (col: number, row: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(ox + col * p, oy + row * p, w * p + 0.35, h * p + 0.35);
  };

  // 躯干与顶部高光/底部微阴影
  rect(2, 0, 8, 5, bodyColor);
  rect(2, 0, 8, 0.7, hiColor);
  rect(2, 4.3, 8, 0.7, darkColor);

  // 两侧小钳/手臂（防护开启时略微抬起）
  const armRow = 2 - armsUp * 0.65;
  rect(0, armRow, 2, 1.3, bodyColor);
  rect(10, armRow, 2, 1.3, bodyColor);

  // 底部四条小腿
  const legShiftA = Math.sin(walkPhase) * 0.32;
  const legShiftB = -legShiftA;
  rect(2.2, 5, 1.15, 1.8 + legShiftA, darkColor);
  rect(4.2, 5, 1.15, 1.8 + legShiftB, darkColor);
  rect(6.65, 5, 1.15, 1.8 + legShiftA, darkColor);
  rect(8.65, 5, 1.15, 1.8 + legShiftB, darkColor);

  // 双眼（偶发自然眨眼）
  if (blink) {
    rect(3.4, 2.0, 1.2, 0.45, eyeColor);
    rect(7.4, 2.0, 1.2, 0.45, eyeColor);
  } else {
    rect(3.4, 1.4, 1.15, 1.35, eyeColor);
    rect(7.45, 1.4, 1.15, 1.35, eyeColor);
  }

  ctx.restore();
}

export type ProtectionFlowProps = {
  locale: LocaleCode;
  connected: boolean;
  protectionEnabled: boolean;
  guardUnverified?: boolean;
  starting: boolean;
  stopping: boolean;
  timezoneMismatch: boolean;
  hasError: boolean;
  exitLabel: string | null;
  exitCity?: string | null;
  exitCountryCode?: string | null;
  exitIp: string | null;
  proxyPort: string | number | null;
  targetTimezone: string | null;
  systemTimezone: string | null;
  browserCloak?: BrowserCloakExecution | null;
  onOpenProxy: () => void;
  onOpenTests: () => void;
  onOpenCompare: () => void;
};

export function ProtectionFlow(props: ProtectionFlowProps) {
  const {
    locale,
    connected,
    protectionEnabled,
    starting,
    stopping,
    timezoneMismatch,
    hasError,
    exitLabel,
    exitCity,
    exitCountryCode,
    targetTimezone,
    systemTimezone,
    onOpenProxy,
    onOpenTests,
    onOpenCompare,
  } = props;

  const zh = locale.startsWith('zh');
  const text = (cn: string, en: string) => (zh ? cn : en);
  const motion = useSyncExternalStore(subscribeMotion, canAnimate, () => false);
  const transitioning = starting || stopping;
  const active = protectionEnabled && connected && !stopping;
  const guardUnknown = !connected || props.guardUnverified;
  const guardBadge = guardUnknown ? text('未确认', 'Unverified') : active ? text('已放行', 'Allowed') : text('拦截中', 'Blocking');
  const guardLabel = guardUnknown ? text('本地拦截状态待确认', 'Local blocking status is unverified')
    : active ? text('受保护通道已就绪', 'Protected session ready') : text('Claude 直连已阻断', 'Direct Claude access blocked');

  // 实时时钟（客户端每秒更新；服务端渲染占位，避免 hydration mismatch）
  const [clockText, setClockText] = useState<string>('--:--:--');
  const [utcOffset, setUtcOffset] = useState<string>('');
  useEffect(() => {
    const update = () => {
      if (active && targetTimezone) {
        setClockText(formatClock(targetTimezone));
        setUtcOffset(formatUtcOffset(targetTimezone));
      } else {
        setClockText(formatClock(null));
        setUtcOffset('');
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [active, targetTimezone]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scheduleFrameRef = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState(false);

  // 3D 交互状态保存在 ref 中，保证 60fps 渲染不触发 React 重渲染。
  const stateRef = useRef({
    active,
    motion,
    rotY: HOME_ROTATION,
    tiltX: HOME_TILT,
    velY: 0,
    velX: 0,
    hoverX: 0,
    hoverY: 0,
    hovering: false,
    dragging: false,
    dragMoved: false,
    lastX: 0,
    lastY: 0,
    mix: active ? 1 : 0,
    burst: 0,
    phase: 0,
    orbitAng: START_ORBIT,
    destXYZ: toUnitXYZ(resolveCoords(targetTimezone, exitCountryCode)),
    originXYZ: toUnitXYZ({ lat: 31.23, lon: 121.47 }),
  });

  useEffect(() => {
    const s = stateRef.current;
    s.active = active;
    s.motion = motion;
    if (!motion) s.orbitAng = START_ORBIT;
    s.destXYZ = toUnitXYZ(resolveCoords(targetTimezone, exitCountryCode));
    try {
      const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (localZone && TIMEZONE_COORDS[localZone]) {
        s.originXYZ = toUnitXYZ(TIMEZONE_COORDS[localZone]);
      }
    } catch {
      // 保留默认坐标
    }
    scheduleFrameRef.current?.();
  }, [active, motion, targetTimezone, exitCountryCode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = GLOBE_WIDTH;
    const H = GLOBE_HEIGHT;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const R = 82;
    const cx = W / 2;
    const cy = H / 2 - 2;
    let rafId = 0;
    let previousTime = 0;
    const earth = createNightEarth(Math.round(R * 2 * dpr), () => scheduleFrame());

    const rotYFn = (p: { x: number; y: number; z: number }, a: number) => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
    };
    const rotXFn = (p: { x: number; y: number; z: number }, a: number) => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c };
    };

    const computeOrbitPoint = (ang: number, radius: number, tiltX: number, tiltZ: number) => {
      let p = { x: Math.cos(ang), y: 0, z: Math.sin(ang) };
      p = rotXFn(p, tiltX);
      const cz = Math.cos(tiltZ);
      const sz = Math.sin(tiltZ);
      const rx = p.x * cz - p.y * sz;
      const ry = p.x * sz + p.y * cz;
      return { sx: cx + rx * radius, sy: cy - ry * radius, z: p.z };
    };

    const drawOrbitRing = (
      radius: number,
      tiltX: number,
      tiltZ: number,
      backHalf: boolean,
      color: string,
      lineWidth: number,
      dashed: number[] | null
    ) => {
      const steps = 40;
      const startAng = backHalf ? Math.PI : 0;
      const endAng = backHalf ? Math.PI * 2 : Math.PI;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const ang = startAng + (i / steps) * (endAng - startAng);
        const pt = computeOrbitPoint(ang, radius, tiltX, tiltZ);
        if (i === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'butt';
      if (dashed) ctx.setLineDash(dashed);
      ctx.stroke();
      ctx.restore();
    };

    const scheduleFrame = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (time: number) => {
      rafId = 0;
      const s = stateRef.current;
      // Limit the dashboard to 30 fps and clamp the first step after resuming.
      const elapsed = time - previousTime;
      if (s.motion && elapsed < 32) { scheduleFrame(); return; }
      const dt = Math.min(elapsed / 1000, 0.05);
      previousTime = time;
      if (s.motion) {
        s.phase += dt;
        s.orbitAng = (s.orbitAng + dt * 0.78) % (Math.PI * 2);
      }

      if (!s.dragging) {
        if (s.motion) {
          s.rotY += s.velY + dt * (s.active ? 0.037 : 0.025);
          s.tiltX += s.velX;
          s.velY *= 0.93;
          s.velX *= 0.9;
          // 轻微回弹至舒适倾角，悬停时向鼠标微倾
          const targetTilt = HOME_TILT + (s.hovering ? s.hoverY * 0.18 : 0);
          if (Math.abs(s.velX) < 0.002) {
            s.tiltX += (targetTilt - s.tiltX) * 0.04;
          }
        } else {
          s.velY = 0;
          s.velX = 0;
        }
      }
      s.tiltX = Math.max(-0.85, Math.min(0.85, s.tiltX));
      s.mix += ((s.active ? 1 : 0) - s.mix) * (s.motion ? 0.08 : 1);
      if (s.burst > 0) s.burst = s.motion ? Math.max(0, s.burst - 0.025) : 0;

      const mix = s.mix;
      const effectiveRotY = s.rotY + (s.hovering && !s.dragging ? s.hoverX * 0.16 : 0);
      const project = (p: { x: number; y: number; z: number }, scale = R) => {
        const q = rotXFn(rotYFn(p, effectiveRotY), s.tiltX);
        return { sx: cx + q.x * scale, sy: cy - q.y * scale, z: q.z };
      };

      const orbitTiltX = 0.43 + s.tiltX * 0.20;
      const orbitTiltZ = 0.24;
      const orbitRadius = R * 1.68;
      const orbit = computeOrbitPoint(s.orbitAng, orbitRadius, orbitTiltX, orbitTiltZ);
      const crabScale = 1.14 + (orbit.z + 1) * 0.15;
      const crabOpts: CrabDrawOptions = {
        alpha: 0.86 + (orbit.z + 1) * 0.07,
        blink: s.motion && s.phase % 4.2 > 4.06,
        armsUp: mix,
        walkPhase: s.motion ? s.phase * 4 : 0,
      };
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#80bfea';
      for (const star of STARS) {
        ctx.beginPath();
        ctx.arc(star.x * W, star.y * H, star.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      const halo = ctx.createRadialGradient(cx, cy, R - 2, cx, cy, R + 18);
      halo.addColorStop(0, 'rgba(28,174,255,.55)');
      halo.addColorStop(0.22, 'rgba(24,155,255,.24)');
      halo.addColorStop(1, 'rgba(15,98,245,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(cx - R - 18, cy - R - 18, R * 2 + 36, R * 2 + 36);

      const dash = mix > 0.5 ? null : [4, 5];
      drawOrbitRing(R * 1.44, -0.38, -0.30, true, '#584795', 0.8, null);
      drawOrbitRing(orbitRadius, orbitTiltX, orbitTiltZ, true, '#347da7', 1, dash);
      if (orbit.z < 0) drawClaudeCrab(ctx, orbit.sx, orbit.sy, crabScale, crabOpts);

      // The opaque sphere occludes the mascot only on the far side of its orbit.
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#0a315a';
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      const globe = earth.render(effectiveRotY, s.tiltX);
      if (globe) ctx.drawImage(globe, cx - R, cy - R, R * 2, R * 2);
      const atmosphere = ctx.createRadialGradient(cx, cy, R * 0.73, cx, cy, R);
      atmosphere.addColorStop(0, 'rgba(20,149,232,0)');
      atmosphere.addColorStop(0.86, 'rgba(16,145,232,.24)');
      atmosphere.addColorStop(1, 'rgba(96,222,255,.82)');
      ctx.fillStyle = atmosphere;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, R, -2.98, -0.42);
      ctx.strokeStyle = '#99e6ff';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // In the active state the route and moving light follow the same great-circle arc.
      if (mix > 0.04) {
        const steps = 36;
        const drawSteps = Math.max(2, Math.floor(steps * mix));
        const routePoint = (u: number) => {
          const lx = s.originXYZ.x * (1 - u) + s.destXYZ.x * u;
          const ly = s.originXYZ.y * (1 - u) + s.destXYZ.y * u;
          const lz = s.originXYZ.z * (1 - u) + s.destXYZ.z * u;
          const len = Math.hypot(lx, ly, lz) || 1;
          const lift = 1 + Math.sin(u * Math.PI) * 0.13;
          return project({ x: lx / len, y: ly / len, z: lz / len }, R * lift);
        };
        const isVisible = (p: ReturnType<typeof routePoint>) => p.z >= 0 || Math.hypot(p.sx - cx, p.sy - cy) > R;
        ctx.save();
        ctx.beginPath();
        let segmentOpen = false;
        for (let i = 0; i <= drawSteps; i++) {
          const pr = routePoint(i / steps);
          if (!isVisible(pr)) { segmentOpen = false; continue; }
          if (!segmentOpen) ctx.moveTo(pr.sx, pr.sy);
          else ctx.lineTo(pr.sx, pr.sy);
          segmentOpen = true;
        }
        const aGrad = ctx.createLinearGradient(cx - 40, cy + 20, cx + 40, cy - 30);
        aGrad.addColorStop(0, '#aa8bff');
        aGrad.addColorStop(1, '#45dfea');
        ctx.strokeStyle = aGrad;
        ctx.lineWidth = 2.15;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();

        if (s.motion) {
          const u = (s.phase * 0.42) % 1;
          const pr = routePoint(u);
          if (u < mix && isVisible(pr)) {
            ctx.beginPath();
            ctx.arc(pr.sx, pr.sy, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = '#fffefa';
            ctx.fill();
            ctx.strokeStyle = '#45dfea';
            ctx.lineWidth = 1.45;
            ctx.stroke();
          }
        }
      }

      drawOrbitRing(R * 1.44, -0.38, -0.30, false, 'rgba(154,135,255,.44)', 0.8, null);
      drawOrbitRing(orbitRadius, orbitTiltX, orbitTiltZ, false, mix > 0.5 ? '#49deff' : '#70a2be', 1.1, dash);

      // 目标落点定位涟漪与点击脉冲。
      const dPr = project(s.destXYZ);
      if (mix > 0.5 && dPr.z >= 0) {
        if (s.motion) {
          const rip = (s.phase * 0.7) % 1;
          ctx.beginPath();
          ctx.arc(dPr.sx, dPr.sy, 4 + rip * 12, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(69,223,234,${((1 - rip) * 0.65 * mix).toFixed(2)})`;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        if (s.burst > 0) {
          const br = 5 + (1 - s.burst) * 22;
          ctx.beginPath();
          ctx.arc(dPr.sx, dPr.sy, br, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(69,223,234,${(s.burst * 0.85).toFixed(2)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(dPr.sx, dPr.sy, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = '#45dfea';
        ctx.fill();
        ctx.strokeStyle = '#fffefa';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      if (orbit.z >= 0) drawClaudeCrab(ctx, orbit.sx, orbit.sy, crabScale, crabOpts);

      if (s.motion) {
        scheduleFrame();
      }
    };

    scheduleFrameRef.current = scheduleFrame;
    scheduleFrame();
    return () => {
      scheduleFrameRef.current = null;
      earth.dispose();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = stateRef.current;
    s.dragging = true;
    s.dragMoved = false;
    s.lastX = event.clientX;
    s.lastY = event.clientY;
    s.velY = 0;
    s.velX = 0;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    scheduleFrameRef.current?.();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = stateRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      s.hoverX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      s.hoverY = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      s.hovering = true;
    }
    if (!s.dragging) {
      scheduleFrameRef.current?.();
      return;
    }
    const dx = event.clientX - s.lastX;
    const dy = event.clientY - s.lastY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) s.dragMoved = true;
    s.lastX = event.clientX;
    s.lastY = event.clientY;
    s.rotY += dx * 0.012;
    s.tiltX = Math.max(-0.85, Math.min(0.85, s.tiltX + dy * 0.01));
    if (s.motion) {
      s.velY = dx * 0.008;
      s.velX = dy * 0.005;
    }
    scheduleFrameRef.current?.();
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const s = stateRef.current;
    if (!s.dragging) return;
    s.dragging = false;
    setDragging(false);
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    if (!s.dragMoved && s.motion) {
      s.burst = 1;
    }
    scheduleFrameRef.current?.();
  };

  const handlePointerLeave = () => {
    const s = stateRef.current;
    s.hovering = false;
    s.hoverX = 0;
    s.hoverY = 0;
    scheduleFrameRef.current?.();
  };

  const handleDoubleClick = () => {
    const s = stateRef.current;
    s.rotY = HOME_ROTATION;
    s.tiltX = HOME_TILT;
    s.velY = 0;
    s.velX = 0;
    if (s.motion) s.burst = 1;
    scheduleFrameRef.current?.();
  };

  const cityShort = exitCity || exitLabel || (targetTimezone ? targetTimezone.split('/').pop()?.replaceAll('_', ' ') : null);
  const clockSub = active
    ? (timezoneMismatch
      ? text('系统时区待对齐', 'System timezone mismatch')
      : cityShort
        ? text(`${cityShort} · 已与出口同步`, `${cityShort} · synced to exit`)
        : text('已与目标地区同步', 'Synced to target region'))
    : text('保持本机原始时区', 'Keeping local timezone');

  const tone = !connected || hasError || timezoneMismatch ? 'danger' : active ? 'ok' : 'muted';
  const showWarning = !connected || hasError || timezoneMismatch;
  const warningLabel = !connected
    ? text('本机服务未连接', 'Local service disconnected')
    : timezoneMismatch
      ? text('系统时区与目标出口不一致', 'System timezone does not match target exit')
      : text('存在运行异常，点击查看详情', 'Runtime issue detected; select to review');

  return (
    <div
      className="workspace-flow workspace-flow--guard workspace-flow--globe"
      data-tone={tone}
      data-active={active}
      data-transition={transitioning}
      data-motion={motion}
      role="group"
      aria-label={
        active
          ? timezoneMismatch
            ? text('环境防护 3D 经纬球：防护运行中，Claude 小人沿实线绕地球运行，系统时区待对齐，支持鼠标拖拽旋转', 'Environment protection 3D globe: active, Claude mascot on its solid orbit, system timezone mismatch; drag to rotate')
            : text('环境防护 3D 经纬球：防护运行中，Claude 小人沿实线绕地球运行，已同步目标时区与外部出口，支持鼠标拖拽旋转', 'Environment protection 3D globe: active, Claude mascot on its solid orbit, synced to target timezone and exit; drag to rotate')
          : text(`环境防护 3D 经纬球：防护未开启，Claude 小人位于虚线环绕轨道，${guardLabel}，支持鼠标拖拽旋转`, `Environment protection 3D globe: inactive, Claude icon orbiting outside, ${guardLabel}; drag to rotate`)
      }
    >
      <div className="gflow-row">
        <div className="gflow-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="gflow-canvas"
            data-dragging={dragging}
            width={GLOBE_WIDTH}
            height={GLOBE_HEIGHT}
            title={text('拖拽旋转 3D 地球 · 单击脉冲定位 · 双击复位', 'Drag to rotate 3D globe · click to ping · double-click to reset')}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            onDoubleClick={handleDoubleClick}
          />
          {showWarning && (
            <button
              type="button"
              className="gflow-warning"
              onClick={timezoneMismatch ? onOpenTests : onOpenProxy}
              aria-label={warningLabel}
              title={warningLabel}
            >
              !
            </button>
          )}
        </div>

        <div className="gflow-readouts">
          <button
            type="button"
            className="gflow-card gflow-card--sage gflow-card--clock"
            title={
              active
                ? text(`目标时区 ${targetTimezone ?? '—'} · 系统时区 ${systemTimezone ?? '—'} · 点击查看检测项`, `Target ${targetTimezone ?? '—'} · System ${systemTimezone ?? '—'} · view tests`)
                : text('开启防护后自动同步目标地区时间与受管环境', 'Enable protection to sync target region clock and environment')
            }
            onClick={onOpenTests}
          >
            <span className="gflow-card__top">
              <span>{active ? text('目标地区时间', 'Target region time') : text('本机当前时间', 'Local system time')}</span>
              <span className="gflow-offset">{active ? (utcOffset || text('已同步', 'Synced')) : text('未同步', 'Unsynced')}</span>
            </span>
            <strong className="gflow-clock-time">{clockText}</strong>
            <small className="gflow-card__sub">{clockSub}</small>
          </button>

          <button
            type="button"
            className="gflow-card gflow-card--accent"
            title={guardLabel}
            onClick={onOpenCompare}
          >
            <span className="gflow-card__top">
              <span>{text('本地防误连', 'Local guard')}</span>
              <span className="gflow-guard-badge">{guardBadge}</span>
            </span>
            <strong>{guardLabel}</strong>
          </button>
        </div>
      </div>

      <span className="eflow-sr-only">
        {active && !guardUnknown ? text('环境防护链路已激活', 'Protection pipeline active') : guardLabel}
      </span>
    </div>
  );
}
