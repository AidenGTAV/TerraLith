import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Language } from '../../game/constants';
import { getUI } from '../../game/i18n';
import type { PlayerPreviewRenderOpts } from '../../game/models';
import type { ArmorSlots } from '../../game/rules';

interface PlayerPreviewCanvasProps {
  armor: ArmorSlots;
  heldItemId: string | null;
  language: Language;
  onRenderCharacterPreview?: (canvas: HTMLCanvasElement, opts: PlayerPreviewRenderOpts) => void;
}

const DEFAULT_YAW = 0.28;

/** Interactive drag-to-rotate 3D preview of the player wearing equipped armor & held item. */
export const PlayerPreviewCanvas: React.FC<PlayerPreviewCanvasProps> = ({
  armor,
  heldItemId,
  language,
  onRenderCharacterPreview,
}) => {
  const ui = getUI(language);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const yawRef = useRef<number>(DEFAULT_YAW);
  const pitchRef = useRef<number>(0);
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const [isDragging, setIsDragging] = useState(false);

  const latestDataRef = useRef({ armor, heldItemId, onRenderCharacterPreview });
  latestDataRef.current = { armor, heldItemId, onRenderCharacterPreview };

  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    const startMs = performance.now();

    const frame = (now: number) => {
      const { armor: curArmor, heldItemId: curHeld, onRenderCharacterPreview: renderFn } =
        latestDataRef.current;
      const canvas = canvasRef.current;

      // Throttle to ~30fps when idle, full 60fps while actively rotating
      const minInterval = draggingRef.current.active ? 14 : 32;
      if (canvas && renderFn && !document.hidden && now - lastDrawMs >= minInterval) {
        lastDrawMs = now;
        renderFn(canvas, {
          armor: curArmor,
          heldItemId: curHeld,
          yawRad: yawRef.current,
          pitchRad: pitchRef.current,
          animTimeSec: (now - startMs) * 0.001,
        });
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current.active) return;
    const dx = e.clientX - draggingRef.current.lastX;
    const dy = e.clientY - draggingRef.current.lastY;
    draggingRef.current.lastX = e.clientX;
    draggingRef.current.lastY = e.clientY;
    yawRef.current += dx * 0.016;
    pitchRef.current = Math.max(-0.35, Math.min(0.35, pitchRef.current + dy * 0.008));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingRef.current.active) {
      draggingRef.current.active = false;
      setIsDragging(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture already released
      }
    }
  };

  const handleReset = () => {
    yawRef.current = DEFAULT_YAW;
    pitchRef.current = 0;
  };

  return (
    <div className="relative flex-1 h-[166px] rounded-xl bg-gradient-to-b from-slate-900/65 via-[#070b11]/90 to-[#05080d]/95 border border-white/10 overflow-hidden flex items-center justify-center group shadow-[inset_0_2px_12px_rgba(0,0,0,0.8)]">
      {/* Subtle hero spotlight & floor shadow */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 38%, rgba(56, 189, 248, 0.12) 0%, rgba(245, 158, 11, 0.06) 45%, transparent 72%)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute bottom-4 w-24 h-3.5 rounded-full bg-black/70 blur-[4px] pointer-events-none"
      />

      <canvas
        ref={canvasRef}
        width={192}
        height={264}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleReset}
        aria-label={ui.armorEquipTitle}
        className={`relative z-10 w-[122px] h-[166px] touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      />

      <button
        type="button"
        onClick={handleReset}
        title={ui.dragToRotate}
        className="absolute top-1.5 right-1.5 z-20 p-1 rounded-md bg-slate-950/75 border border-white/10 text-slate-400 hover:text-amber-200 hover:border-amber-400/45 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        aria-label="Reset rotation"
      >
        <RotateCcw className="w-3 h-3" />
      </button>

      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-20 pointer-events-none px-2 py-0.5 rounded-full bg-slate-950/80 border border-white/10 text-[9px] text-slate-400 whitespace-nowrap opacity-80 group-hover:opacity-100 transition-opacity">
        {ui.dragToRotate}
      </div>
    </div>
  );
};
