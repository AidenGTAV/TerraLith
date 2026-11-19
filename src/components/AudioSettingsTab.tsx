import React, { useRef } from 'react';
import {
  AUDIO_CATEGORY_ORDER,
  DEFAULT_AUDIO_VOLUMES,
  DEFAULT_MASTER_VOLUME,
  toggleChannelMute,
  type AudioCategory,
} from '../game/audioMix';
import type { GameSettings } from '../game/constants';
import { getUI } from '../game/i18n';

interface AudioSettingsTabProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
}

const SpeakerIcon: React.FC<{ muted: boolean; level: number }> = ({ muted, level }) => {
  if (muted || level <= 0.001) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-4 h-4"
        aria-hidden="true"
      >
        <path d="M11 5L6 9H2v6h4l5 4V5z" />
        <line x1="22" y1="9" x2="16" y2="15" />
        <line x1="16" y1="9" x2="22" y2="15" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden="true"
    >
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      {level >= 0.5 && <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />}
    </svg>
  );
};

export const AudioSettingsTab: React.FC<AudioSettingsTabProps> = ({ settings, onChange }) => {
  const ui = getUI(settings.language);
  const rememberedRef = useRef<Partial<Record<'master' | AudioCategory, number>>>({});

  const masterMuted = settings.masterVolume <= 0.001;

  const handleMasterSlider = (val: number) => {
    if (val > 0.001) rememberedRef.current.master = val;
    onChange({ ...settings, masterVolume: val });
  };

  const handleMasterMuteToggle = () => {
    const res = toggleChannelMute(
      settings.masterVolume,
      rememberedRef.current.master,
      DEFAULT_MASTER_VOLUME
    );
    rememberedRef.current.master = res.rememberedVolume;
    onChange({ ...settings, masterVolume: res.nextVolume });
  };

  const handleCategorySlider = (cat: AudioCategory, val: number) => {
    if (val > 0.001) rememberedRef.current[cat] = val;
    onChange({
      ...settings,
      audioVolumes: {
        ...settings.audioVolumes,
        [cat]: val,
      },
    });
  };

  const handleCategoryMuteToggle = (cat: AudioCategory) => {
    const current = settings.audioVolumes[cat];
    const res = toggleChannelMute(current, rememberedRef.current[cat], DEFAULT_AUDIO_VOLUMES[cat]);
    rememberedRef.current[cat] = res.rememberedVolume;
    onChange({
      ...settings,
      audioVolumes: {
        ...settings.audioVolumes,
        [cat]: res.nextVolume,
      },
    });
  };

  const handleResetAudio = () => {
    rememberedRef.current = {};
    onChange({
      ...settings,
      masterVolume: DEFAULT_MASTER_VOLUME,
      audioVolumes: { ...DEFAULT_AUDIO_VOLUMES },
    });
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <p className="text-[11px] text-slate-300 min-w-0">{ui.audioMixerHint}</p>
        <button
          type="button"
          onClick={handleResetAudio}
          className="game-btn px-2.5 py-1 text-[11px] whitespace-nowrap shrink-0"
        >
          {ui.audioResetBtn}
        </button>
      </div>

      {/* Prominent Master Volume Card */}
      <div className="voxel-card-inset rounded-lg p-3 mb-2.5 border border-amber-400/25">
        <div className="flex items-start gap-2.5 mb-1.5">
          <button
            type="button"
            onClick={handleMasterMuteToggle}
            aria-label={`${ui.volumeLabel}: ${masterMuted ? ui.audioUnmuteChannel : ui.audioMuteChannel}`}
            aria-pressed={masterMuted}
            className={`mt-0.5 w-8 h-8 shrink-0 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
              masterMuted
                ? 'bg-red-950/60 border-red-400/40 text-red-300 hover:border-red-300/70'
                : 'bg-amber-600/20 border-amber-400/40 text-amber-200 hover:bg-amber-600/35'
            }`}
          >
            <SpeakerIcon muted={masterMuted} level={settings.masterVolume} />
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="audio-slider-master"
                className="text-xs font-semibold text-amber-100 cursor-pointer"
              >
                {ui.volumeLabel}
              </label>
              <span
                className={`font-mono-tabular text-xs font-semibold ${
                  masterMuted ? 'text-slate-400' : 'text-amber-300'
                }`}
              >
                {Math.round(settings.masterVolume * 100)}%
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug mt-0.5">{ui.audioMasterDesc}</p>
          </div>
        </div>
        <input
          id="audio-slider-master"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.masterVolume}
          onChange={(e) => handleMasterSlider(Number(e.target.value))}
          className="voxel-range w-full"
        />
      </div>

      {/* Individual Category Volume Channels */}
      <div
        className={`space-y-1.5 overflow-y-auto voxel-scroll pr-1 flex-1 transition-opacity ${
          masterMuted ? 'opacity-60' : 'opacity-100'
        }`}
      >
        {AUDIO_CATEGORY_ORDER.map((cat) => {
          const val = settings.audioVolumes[cat];
          const isMuted = val <= 0.001;
          const label = ui.audioCategoryLabels[cat];
          const desc = ui.audioCategoryDescriptions[cat];
          const inputId = `audio-slider-${cat}`;

          return (
            <div
              key={cat}
              className="rounded-lg px-3 py-2 bg-[#0b1017]/75 border border-white/10 hover:border-white/20 transition-colors"
            >
              <div className="flex items-start gap-2.5 mb-1">
                <button
                  type="button"
                  onClick={() => handleCategoryMuteToggle(cat)}
                  aria-label={`${label}: ${isMuted ? ui.audioUnmuteChannel : ui.audioMuteChannel}`}
                  aria-pressed={isMuted}
                  className={`mt-0.5 w-7 h-7 shrink-0 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                    isMuted
                      ? 'bg-slate-900/90 border-white/15 text-slate-500 hover:text-slate-200 hover:border-white/30'
                      : 'bg-slate-800/80 border-white/15 text-amber-300 hover:border-amber-400/50'
                  }`}
                >
                  <SpeakerIcon muted={isMuted} level={val} />
                </button>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor={inputId}
                      className={`text-xs font-semibold cursor-pointer ${
                        isMuted ? 'text-slate-400' : 'text-slate-100'
                      }`}
                    >
                      {label}
                    </label>
                    <span
                      className={`font-mono-tabular text-xs font-semibold ${
                        isMuted ? 'text-slate-500' : 'text-amber-300'
                      }`}
                    >
                      {Math.round(val * 100)}%
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug mt-0.5">{desc}</p>
                </div>
              </div>
              <input
                id={inputId}
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={val}
                onChange={(e) => handleCategorySlider(cat, Number(e.target.value))}
                className="voxel-range w-full"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
