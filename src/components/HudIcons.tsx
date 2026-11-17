import React, { useEffect, useRef } from 'react';

export const HeartIcon: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
    {/* Dark crisp outline */}
    <path
      d="M9 16.2L7.7 15C3.4 11.1 1 8.9 1 5.9C1 3.5 2.9 1.7 5.2 1.7C6.6 1.7 8 2.4 9 3.6C10 2.4 11.4 1.7 12.8 1.7C15.1 1.7 17 3.5 17 5.9C17 8.9 14.6 11.1 10.3 15L9 16.2Z"
      fill="#1e242e"
      stroke="#0b0e14"
      strokeWidth="1.2"
    />
    {state === 'full' && (
      <>
        <path
          d="M9 15L8 14C4.2 10.5 2.1 8.5 2.1 6C2.1 4.2 3.5 2.8 5.3 2.8C6.5 2.8 7.8 3.5 9 4.9C10.2 3.5 11.5 2.8 12.7 2.8C14.5 2.8 15.9 4.2 15.9 6C15.9 8.5 13.8 10.5 10 14L9 15Z"
          fill="#dc2626"
        />
        <path d="M4.2 4.6C4.7 4 5.5 3.8 6.2 4.1" stroke="#fca5a5" strokeWidth="1.2" strokeLinecap="round" fill="none" />
      </>
    )}
    {state === 'half' && (
      <>
        <path
          d="M9 15L8 14C4.2 10.5 2.1 8.5 2.1 6C2.1 4.2 3.5 2.8 5.3 2.8C6.5 2.8 7.8 3.5 9 4.9V15Z"
          fill="#dc2626"
        />
        <path d="M4.2 4.6C4.7 4 5.5 3.8 6.2 4.1" stroke="#fca5a5" strokeWidth="1.2" strokeLinecap="round" fill="none" />
      </>
    )}
  </svg>
);

export const HungerIcon: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
    {/* Drumstick outline */}
    <path
      d="M5.2 2.2C7.8 1.5 10.5 2.8 11.5 5.2C12 6.5 11.8 8 11 9.2L14.2 12.4C14.8 13 14.8 14 14.2 14.6C13.6 15.2 12.6 15.2 12 14.6L8.8 11.4C7.6 12.2 6.1 12.4 4.8 11.9C2.4 10.9 1.1 8.2 1.8 5.6C2.3 3.9 3.6 2.7 5.2 2.2Z"
      fill="#1e242e"
      stroke="#0b0e14"
      strokeWidth="1.2"
    />
    {state !== 'empty' && (
      <>
        <path
          d="M10.4 9.7L13.6 12.9C13.9 13.2 13.9 13.8 13.6 14.1C13.3 14.4 12.7 14.4 12.4 14.1L9.2 10.9Z"
          fill="#e2e8f0"
        />
        <path
          d={
            state === 'full'
              ? 'M5.5 3.1C7.5 2.5 9.8 3.6 10.6 5.6C11.1 7 10.7 8.7 9.6 9.8C8.5 10.9 6.8 11.3 5.4 10.8C3.4 10 2.3 7.7 2.9 5.7C3.3 4.4 4.3 3.5 5.5 3.1Z'
              : 'M5.5 3.1C6.5 2.8 7.5 2.9 8.4 3.4L5.8 10.9C5.6 10.9 5.5 10.8 5.4 10.8C3.4 10 2.3 7.7 2.9 5.7C3.3 4.4 4.3 3.5 5.5 3.1Z'
          }
          fill="#d97706"
        />
        <circle cx="5.4" cy="5.2" r="1" fill="#fbbf24" opacity="0.7" />
      </>
    )}
  </svg>
);

export const AirBubbleIcon: React.FC<{ state: 'full' | 'popping' | 'empty' }> = ({ state }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
    {state === 'empty' && (
      <circle
        cx="9"
        cy="9"
        r="6.2"
        fill="rgba(12, 74, 110, 0.25)"
        stroke="rgba(125, 211, 252, 0.28)"
        strokeWidth="1.1"
        strokeDasharray="2.2 2"
      />
    )}
    {state === 'popping' && (
      <>
        <circle cx="9" cy="9" r="6.4" fill="rgba(56, 189, 248, 0.28)" stroke="#7dd3fc" strokeWidth="1.2" strokeDasharray="3.2 2.2" />
        <path d="M5.5 6.2C6.4 5.2 7.6 4.7 9 4.7" stroke="#e0f2fe" strokeWidth="1.2" strokeLinecap="round" fill="none" />
      </>
    )}
    {state === 'full' && (
      <>
        <circle cx="9" cy="9" r="6.6" fill="rgba(14, 165, 233, 0.42)" stroke="#38bdf8" strokeWidth="1.25" />
        <circle cx="9" cy="9" r="5.3" fill="rgba(125, 211, 252, 0.28)" />
        <path d="M5.4 6.6C6.1 5.2 7.4 4.5 9 4.5" stroke="#f0f9ff" strokeWidth="1.4" strokeLinecap="round" fill="none" />
        <circle cx="11.8" cy="11.6" r="1.1" fill="#bae6fd" opacity="0.7" />
      </>
    )}
  </svg>
);

export const ArmorIcon: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
    <path
      d="M9 1.6L15.4 4V8.8C15.4 12.6 12.6 15.6 9 16.6C5.4 15.6 2.6 12.6 2.6 8.8V4L9 1.6Z"
      fill="#1e242e"
      stroke="#0b0e14"
      strokeWidth="1.2"
    />
    {state === 'full' && (
      <>
        <path
          d="M9 2.6L14.2 4.6V8.8C14.2 11.9 11.9 14.4 9 15.3C6.1 14.4 3.8 11.9 3.8 8.8V4.6L9 2.6Z"
          fill="#94a3b8"
        />
        <path d="M9 2.6L14.2 4.6V8.8C14.2 11.9 11.9 14.4 9 15.3V2.6Z" fill="#64748b" />
        <path d="M5.2 5.4L8.3 4.2" stroke="#e2e8f0" strokeWidth="1.2" strokeLinecap="round" />
      </>
    )}
    {state === 'half' && (
      <>
        <path
          d="M9 2.6V15.3C6.1 14.4 3.8 11.9 3.8 8.8V4.6L9 2.6Z"
          fill="#94a3b8"
        />
        <path d="M5.2 5.4L8.3 4.2" stroke="#e2e8f0" strokeWidth="1.2" strokeLinecap="round" />
      </>
    )}
  </svg>
);

export const TerraLithEmblem: React.FC = () => (
  <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true" className="drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]">
    <defs>
      <linearGradient id="tlTop" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#65a30d" />
        <stop offset="100%" stopColor="#3f6212" />
      </linearGradient>
      <linearGradient id="tlLeft" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#784b2a" />
        <stop offset="100%" stopColor="#4a2e19" />
      </linearGradient>
      <linearGradient id="tlRight" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#5c381f" />
        <stop offset="100%" stopColor="#331e0f" />
      </linearGradient>
    </defs>
    {/* Isometric Voxel Cube */}
    <polygon points="34,6 60,20 34,34 8,20" fill="url(#tlTop)" stroke="#a3e635" strokeOpacity="0.45" strokeWidth="1" />
    <polygon points="8,20 34,34 34,62 8,48" fill="url(#tlLeft)" stroke="#d97706" strokeOpacity="0.2" strokeWidth="1" />
    <polygon points="60,20 34,34 34,62 60,48" fill="url(#tlRight)" stroke="#000000" strokeOpacity="0.35" strokeWidth="1" />
    {/* Grass side lip */}
    <polygon points="8,20 34,34 34,40 8,26" fill="#4d7c0f" />
    <polygon points="60,20 34,34 34,40 60,26" fill="#365314" />
    {/* Mineral / quartz glint */}
    <polygon points="40,42 46,39 46,45 40,48" fill="#fbbf24" opacity="0.85" />
    <polygon points="18,38 23,41 23,46 18,43" fill="#94a3b8" opacity="0.6" />
  </svg>
);

export const DirectorSectorRadar: React.FC<{ heat: number[] }> = ({ heat }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.min(cx, cy) - 6;

    ctx.clearRect(0, 0, w, h);

    // 8 radial sectors
    const maxHeat = Math.max(1, ...heat);
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2 - Math.PI / 2 - Math.PI / 8;
      const a1 = a0 + Math.PI / 4;
      const val = (heat[i] || 0) / maxHeat;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r * (0.35 + 0.65 * val), a0, a1);
      ctx.closePath();
      ctx.fillStyle = `rgba(245, 158, 11, ${0.18 + val * 0.62})`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Outer ring & crosshair
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
  }, [heat]);

  return (
    <canvas
      ref={canvasRef}
      width={108}
      height={108}
      aria-label="KI-Director 8-Sektoren-Karte"
      className="rounded-full bg-slate-950/80 border border-white/10"
    />
  );
};
