import React, { useEffect, useMemo, useRef } from 'react';
import type { Language } from '../game/constants';
import {
  buildTreasureMapBaseCanvas,
  renderTreasureMapFrame,
  TREASURE_MAP_RES,
} from '../game/treasureMap';

interface TreasureMapSheetProps {
  seed: number;
  targetX: number;
  targetZ: number;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  nearTarget: boolean;
  language: Language;
  expanded: boolean;
}

/**
 * Diegetic weathered parchment nautical/topographic treasure map scroll.
 * Shown when inspecting the map or when holding the map in 3rd-person view.
 */
export const TreasureMapSheet: React.FC<TreasureMapSheetProps> = ({
  seed,
  targetX,
  targetZ,
  playerX,
  playerZ,
  playerYaw,
  nearTarget,
  language,
  expanded,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const cachedBase = useMemo(
    () => buildTreasureMapBaseCanvas(seed, targetX, targetZ, language, TREASURE_MAP_RES),
    [seed, targetX, targetZ, language]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderTreasureMapFrame(
      ctx,
      cachedBase.canvas,
      cachedBase.bounds,
      playerX,
      playerZ,
      playerYaw,
      targetX,
      targetZ,
      nearTarget,
      performance.now() * 0.001
    );
  }, [cachedBase, playerX, playerZ, playerYaw, targetX, targetZ, nearTarget]);

  const sizePx = expanded ? 336 : 216;

  return (
    <aside
      aria-label={language === 'en' ? 'Treasure Map' : 'Schatzkarte'}
      className={`pointer-events-none select-none transition-all duration-200 ${
        expanded
          ? 'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2'
          : 'fixed bottom-24 right-5'
      }`}
    >
      <div className="relative flex flex-col items-center">
        {/* Top wooden scroll dowel */}
        <div
          className="h-3.5 rounded-full flex items-center justify-between px-1 shadow-md"
          style={{
            width: `${sizePx + 22}px`,
            background: 'linear-gradient(180deg, #8b5a2b 0%, #5c3a1d 55%, #3d2410 100%)',
            border: '1px solid #2e1909',
          }}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500/90 border border-amber-900" />
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500/90 border border-amber-900" />
        </div>

        {/* Weathered parchment canvas body */}
        <div
          className="relative -my-1 shadow-[0_14px_34px_rgba(15,10,5,0.68)]"
          style={{
            width: `${sizePx}px`,
            height: `${sizePx}px`,
            borderLeft: '2px solid #5c3d1e',
            borderRight: '2px solid #5c3d1e',
            backgroundColor: '#d9be8b',
          }}
        >
          <canvas
            ref={canvasRef}
            width={TREASURE_MAP_RES}
            height={TREASURE_MAP_RES}
            className="w-full h-full block"
          />
        </div>

        {/* Bottom wooden scroll dowel */}
        <div
          className="h-3.5 rounded-full flex items-center justify-between px-1 shadow-lg"
          style={{
            width: `${sizePx + 22}px`,
            background: 'linear-gradient(180deg, #8b5a2b 0%, #5c3a1d 55%, #3d2410 100%)',
            border: '1px solid #2e1909',
          }}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500/90 border border-amber-900" />
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500/90 border border-amber-900" />
        </div>
      </div>
    </aside>
  );
};
