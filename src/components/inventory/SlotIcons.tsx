import React from 'react';
import type { ArmorSlot } from '../../game/constants';

/** Crisp inline SVG silhouette icons for empty armor equipment slots. */
export const ArmorSilhouetteIcon: React.FC<{ slot: ArmorSlot; className?: string }> = ({
  slot,
  className = 'w-6 h-6 text-sky-300/35',
}) => {
  switch (slot) {
    case 'helmet':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M5 13a7 7 0 0 1 14 0v4.5a1.5 1.5 0 0 1-1.5 1.5H15v-4.5H9V19H6.5A1.5 1.5 0 0 1 5 17.5V13Z" />
          <path d="M12 4v3" />
          <path d="M6 12h12" />
        </svg>
      );
    case 'chestplate':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M8.5 4.5 5 6.5 3 10.5l3.5 1.5L7.5 10v9.5h9V10l1 2 3.5-1.5-2-4-3.5-2a3.5 3.5 0 0 1-7 0Z" />
          <path d="M12 8v11.5" />
        </svg>
      );
    case 'leggings':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M6.5 4h11l1 15.5h-4l-2.5-8.5-2.5 8.5h-4L6.5 4Z" />
          <path d="M6.5 7.5h11" />
        </svg>
      );
    case 'boots':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M4.5 6.5h4.5v7.5l2.5 1.5a1.5 1.5 0 0 1 .5 1.1V19H4.5V6.5Z" />
          <path d="M14 6.5h4.5V19H12v-2.4a1.5 1.5 0 0 1 .6-1.2l1.4-1.1V6.5Z" />
        </svg>
      );
  }
};
