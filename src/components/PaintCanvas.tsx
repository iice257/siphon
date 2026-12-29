import React, { useEffect, useRef, useState } from 'react';

const VERT_SRC = `#version 300 es
void main() {
  vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}`;

// Exact 4-colour swirled Paint FBM shader: yellow (#FFD93B), pink (#FF7AB8), mint (#35D39A), sky (#7DB4FF)
const FRAG_SRC = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 R;
uniform float S, T, L, K;
uniform vec3 M;

float h(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h(i), h(i + vec2(1.0, 0.0)), f.x),
    mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fb(vec2 p) {
  return n(p) * 0.55 + n(p * 2.03 + 3.1) * 0.29 + n(p * 4.1 + 9.7) * 0.16;
}

float wv(float x) {
  float d = x - M.x;
  return (sin(x * 0.008 + T * 0.9) * 7.0 + sin(x * 0.019 - T * 1.3) * 3.5) * (1.0 + K * 2.2)
    + M.z * exp(-d * d / 9000.0) * sin(d * 0.05 - T * 9.0) * 12.0;
}

vec3 pal(int i) {
  i = i % 4;
  return i == 0
    ? vec3(1.0, 0.851, 0.231)
    : i == 1
      ? vec3(1.0, 0.478, 0.722)
      : i == 2
        ? vec3(0.208, 0.827, 0.604)
        : vec3(0.49, 0.706, 1.0);
}

void main() {
  vec2 p = gl_FragCoord.xy / S;
  float d = L + wv(p.x) - p.y;
  float a = smoothstep(0.0, 1.3, d);
  if (a <= 0.0) {
    o = vec4(0.0);
    return;
  }
  vec2 q = p * 0.0026;
  vec2 w = vec2(fb(q + T * 0.05), fb(q + 7.3 - T * 0.04));
  float v = (fb(q * 0.8 + 2.6 * w + vec2(0.0, -T * 0.03)) - 0.2) * 9.0;
  float f = fract(v);
  float e = fwidth(v) * 1.2;
  int i = int(floor(v)) + 8;
  vec3 c = mix(pal(i), pal(i + 1), smoothstep(1.0 - e, 1.0, f));
  c = mix(vec3(1.0), c, smoothstep(3.0, 4.5, d) * 0.55 + 0.45);
  o = vec4(c * a, a);
}`;

interface PaintCanvasProps {
  /** Target paint fill height as a percentage (0..100) of container height. */
  level: number;
  /** Increment to send a lively wave kick across the paint surface. */
  kickSignal?: number;
  className?: string;
}

export const PaintCanvas: React.FC<PaintCanvasProps> = ({
  level,
  kickSignal = 0,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fallback, setFallback] = useState(false);

  const levelRef = useRef(level);
  levelRef.current = Math.max(0, Math.min(100, level));

  const stateRef = useRef({
    t: 22.5,
    currentLevelPx: 0,
    initialized: false,
    kick: 0.4,
    mx: 0,
    mz: 0,
  });

  useEffect(() => {
    if (kickSignal > 0) {
      stateRef.current.kick = Math.min(1.2, stateRef.current.kick + 0.85);
    }
  }, [kickSignal]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;

    const gl = cv.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: 'low-power',
    });

    if (!gl) {
      setFallback(true);
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      setFallback(true);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      setFallback(true);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setFallback(true);
      return;
    }

    gl.useProgram(prog);
    const U = {
      R: gl.getUniformLocation(prog, 'R'),
      S: gl.getUniformLocation(prog, 'S'),
      T: gl.getUniformLocation(prog, 'T'),
      L: gl.getUniformLocation(prog, 'L'),
      K: gl.getUniformLocation(prog, 'K'),
      M: gl.getUniformLocation(prog, 'M'),
    };

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const onPointerMove = (e: PointerEvent) => {
      const rect = cv.getBoundingClientRect();
      if (rect.width <= 0) return;
      stateRef.current.mx = e.clientX - rect.left;
      stateRef.current.mz = Math.min(1, stateRef.current.mz + 0.14);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let rafId = 0;
    let lastTime = 0;
    let destroyed = false;

    const renderFrame = (dt: number, snap: boolean) => {
      const parent = cv.parentElement;
      const w = parent ? parent.clientWidth : window.innerWidth;
      const h = parent ? parent.clientHeight : window.innerHeight;
      if (w <= 0 || h <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = Math.round(w * dpr);
      const H = Math.round(h * dpr);
      if (cv.width !== W || cv.height !== H) {
        cv.width = W;
        cv.height = H;
      }

      const s = stateRef.current;
      const targetPx = (levelRef.current / 100) * h;
      if (!s.initialized || snap) {
        s.currentLevelPx = targetPx;
        s.initialized = true;
      } else {
        s.t += dt;
        s.currentLevelPx += (targetPx - s.currentLevelPx) * Math.min(1, dt * 3.4);
        s.kick *= Math.exp(-dt * 1.8);
        s.mz *= Math.exp(-dt * 2.2);
      }

      gl.viewport(0, 0, W, H);
      gl.uniform2f(U.R, w, h);
      gl.uniform1f(U.S, dpr);
      gl.uniform1f(U.T, s.t);
      gl.uniform1f(U.L, s.currentLevelPx);
      gl.uniform1f(U.K, s.kick);
      gl.uniform3f(U.M, s.mx, 0, s.mz);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const tick = (now: number) => {
      if (destroyed) return;
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) return;
      if (lastTime && now - lastTime < 22) return;
      const dt = lastTime ? Math.min(0.08, (now - lastTime) / 1000) : 0.016;
      lastTime = now;
      renderFrame(dt, false);
    };

    if (reducedMotion) {
      renderFrame(0, true);
    } else {
      renderFrame(0, true);
      rafId = window.requestAnimationFrame(tick);
    }

    const onResize = () => {
      if (reducedMotion) renderFrame(0, true);
    };
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      destroyed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  if (fallback) {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 transition-[height] duration-500 ease-out ${className}`}
        style={{
          height: `${Math.max(0, Math.min(100, level))}%`,
          background:
            'linear-gradient(125deg, #FFD93B 0%, #FF7AB8 38%, #35D39A 72%, #7DB4FF 100%)',
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 w-full h-full block ${className}`}
    />
  );
};
