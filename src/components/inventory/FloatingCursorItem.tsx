import React from 'react';
import type { InventorySlot } from '../../game/rules';

interface FloatingCursorItemProps {
  cursor: InventorySlot | null;
  icons: Record<string, string>;
  mousePos: { x: number; y: number };
}

/** Floating stack attached to the pointer while moving items between slots. */
export const FloatingCursorItem: React.FC<FloatingCursorItemProps> = ({ cursor, icons, mousePos }) => {
  if (!cursor || !icons[cursor.itemId]) return null;

  return (
    <div
      className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-1/2"
      style={{ left: mousePos.x, top: mousePos.y }}
    >
      <div className="relative w-11 h-11 flex items-center justify-center">
        <img
          src={icons[cursor.itemId]}
          alt=""
          className="w-10 h-10 object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.9)]"
        />
        {cursor.count > 1 && (
          <span className="absolute bottom-0 right-0 text-xs font-bold font-mono-tabular text-white drop-shadow-[0_1px_2px_rgba(0,0,0,1)]">
            {cursor.count}
          </span>
        )}
      </div>
    </div>
  );
};
