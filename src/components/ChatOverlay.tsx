import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Language, PlayerRole } from '../game/constants';
import {
  getAutocompleteSuggestions,
  type AutocompleteSuggestion,
  type ChatMessage,
} from '../game/commands';
import { getUI } from '../game/i18n';

interface ChatOverlayProps {
  open: boolean;
  initialDraft: string;
  messages: ChatMessage[];
  history: string[];
  role: PlayerRole;
  language: Language;
  hudHidden?: boolean;
  onSubmit: (text: string) => void;
  onClose: () => void;
}

const PASSIVE_FADE_MS = 8500;

export const ChatOverlay: React.FC<ChatOverlayProps> = ({
  open,
  initialDraft,
  messages,
  history,
  role,
  language,
  hudHidden = false,
  onSubmit,
  onClose,
}) => {
  const ui = getUI(language);
  const [draft, setDraft] = useState(initialDraft);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [savedDraftBeforeHistory, setSavedDraftBeforeHistory] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Sync draft and focus whenever chat opens
  useEffect(() => {
    if (open) {
      setDraft(initialDraft);
      setSelectedSuggestion(0);
      setHistoryCursor(-1);
      setSavedDraftBeforeHistory('');
      const frame = window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [open, initialDraft]);

  // Lightweight fade timer only when closed and recent messages exist
  useEffect(() => {
    if (open || messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (!latest) return;
    const remaining = PASSIVE_FADE_MS - (Date.now() - latest.timestamp);
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current - latest.timestamp >= PASSIVE_FADE_MS) {
        window.clearInterval(id);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [open, messages]);

  // Auto-scroll chat log to bottom on new messages or open
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  const suggestions: AutocompleteSuggestion[] = useMemo(() => {
    if (!open || !draft.startsWith('/')) return [];
    return getAutocompleteSuggestions(draft, { role, language });
  }, [open, draft, role, language]);

  useEffect(() => {
    setSelectedSuggestion(0);
  }, [draft]);

  const visibleMessages = useMemo(() => {
    if (open) return messages;
    return messages.filter((m) => now - m.timestamp < PASSIVE_FADE_MS).slice(-7);
  }, [open, messages, now]);

  const applySuggestion = (s: AutocompleteSuggestion) => {
    setDraft(s.insertText);
    setSelectedSuggestion(0);
    setHistoryCursor(-1);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        const len = s.insertText.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = draft.trim();
    if (cleaned.length > 0) {
      onSubmit(cleaned);
    }
    setDraft('');
    setHistoryCursor(-1);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();

    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (suggestions.length > 0) {
        const chosen = suggestions[selectedSuggestion % suggestions.length];
        if (chosen) applySuggestion(chosen);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length > 0 && historyCursor === -1) {
        setSelectedSuggestion((prev) => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (history.length > 0) {
        if (historyCursor === -1) {
          setSavedDraftBeforeHistory(draft);
          const nextIdx = history.length - 1;
          setHistoryCursor(nextIdx);
          setDraft(history[nextIdx]);
        } else if (historyCursor > 0) {
          const nextIdx = historyCursor - 1;
          setHistoryCursor(nextIdx);
          setDraft(history[nextIdx]);
        }
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length > 0 && historyCursor === -1) {
        setSelectedSuggestion((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (historyCursor !== -1) {
        if (historyCursor < history.length - 1) {
          const nextIdx = historyCursor + 1;
          setHistoryCursor(nextIdx);
          setDraft(history[nextIdx]);
        } else {
          setHistoryCursor(-1);
          setDraft(savedDraftBeforeHistory);
        }
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  };

  if (hudHidden && !open) return null;
  if (!open && visibleMessages.length === 0) return null;

  const isCommand = draft.startsWith('/');

  return (
    <section
      aria-label={language === 'en' ? 'In-Game Chat' : 'Spiel-Chat'}
      data-testid="chat-overlay"
      className={`fixed bottom-32 left-4 z-30 w-[min(480px,calc(100vw-2rem))] flex flex-col gap-1.5 select-text ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      {/* Message Feed */}
      {(open || visibleMessages.length > 0) && (
        <div
          ref={listRef}
          role="log"
          aria-live="polite"
          data-testid="chat-log"
          className={`rounded-lg px-3 py-2 text-xs leading-relaxed transition-opacity duration-150 ${
            open
              ? 'glass-hud max-h-56 overflow-y-auto voxel-scroll'
              : 'bg-slate-950/65 border border-white/10 max-h-44 overflow-hidden'
          }`}
        >
          {visibleMessages.length === 0 ? (
            <div className="text-slate-400 py-1">
              {language === 'en'
                ? 'No messages yet. Type /help to see available commands.'
                : 'Noch keine Nachrichten. Nutze /help für alle verfügbaren Befehle.'}
            </div>
          ) : (
            <ul className="space-y-1">
              {visibleMessages.map((msg) => {
                const age = now - msg.timestamp;
                const fading = !open && age > PASSIVE_FADE_MS - 1800;
                const textColor =
                  msg.kind === 'error'
                    ? 'text-rose-300'
                    : msg.kind === 'success'
                    ? 'text-emerald-200'
                    : msg.kind === 'info'
                    ? 'text-amber-100'
                    : msg.kind === 'system'
                    ? 'text-sky-200'
                    : 'text-slate-100';
                const prefix =
                  msg.kind === 'error'
                    ? language === 'en'
                      ? '[Error]'
                      : '[Fehler]'
                    : msg.kind === 'system'
                    ? '[System]'
                    : msg.kind === 'info'
                    ? '[Info]'
                    : null;

                return (
                  <li
                    key={msg.id}
                    className={`break-words transition-opacity duration-300 ${textColor} ${
                      fading ? 'opacity-45' : 'opacity-100'
                    }`}
                  >
                    {msg.kind === 'chat' && msg.sender && (
                      <span className="font-semibold text-amber-300 mr-1.5">
                        {msg.sender}:
                      </span>
                    )}
                    {prefix && (
                      <span className="font-mono-tabular font-semibold opacity-85 mr-1.5">
                        {prefix}
                      </span>
                    )}
                    <span className={msg.text.startsWith('/') ? 'font-mono-tabular' : ''}>
                      {msg.text}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Autocomplete Suggestions Popup */}
      {open && suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label={language === 'en' ? 'Command suggestions' : 'Befehlsvorschläge'}
          data-testid="chat-autocomplete"
          className="glass-panel rounded-lg p-1.5 text-xs space-y-0.5 max-h-48 overflow-y-auto voxel-scroll"
        >
          {suggestions.map((s, idx) => {
            const active = idx === selectedSuggestion;
            const locked = Boolean(s.adminOnly && role !== 'admin');
            return (
              <button
                key={`${s.value}-${idx}`}
                type="button"
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySuggestion(s);
                }}
                onMouseEnter={() => setSelectedSuggestion(idx)}
                className={`w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  active
                    ? 'bg-amber-500/20 text-amber-100'
                    : 'text-slate-200 hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-tabular font-semibold text-amber-300 shrink-0">
                    {s.label}
                  </span>
                  {s.detail && (
                    <span className="text-[11px] text-slate-300 truncate">{s.detail}</span>
                  )}
                </div>
                {s.adminOnly && (
                  <span
                    className={`text-[10px] font-mono-tabular shrink-0 ${
                      locked ? 'text-rose-300/90' : 'text-amber-300/80'
                    }`}
                  >
                    {ui.chatAdminTag}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Active Input Form */}
      {open && (
        <form onSubmit={handleSubmit} className="glass-panel rounded-lg p-2 space-y-1.5">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setHistoryCursor(-1);
              }}
              onKeyDown={handleKeyDown}
              placeholder={ui.chatPlaceholder}
              aria-label={language === 'en' ? 'Chat input' : 'Chat-Eingabe'}
              data-testid="chat-input"
              maxLength={240}
              autoComplete="off"
              spellCheck={false}
              className={`flex-1 min-w-0 rounded-md bg-[#0b1017]/95 border border-white/15 focus:border-amber-400/80 focus:outline-none px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 ${
                isCommand ? 'font-mono-tabular' : ''
              }`}
            />
            <button
              type="submit"
              className="game-btn game-btn-primary px-3.5 py-2 text-xs shrink-0"
            >
              {ui.chatSendBtn}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
            <span className="truncate">{ui.chatHint}</span>
            <span
              className={`shrink-0 font-medium ${
                role === 'admin' ? 'text-amber-300' : 'text-slate-300'
              }`}
            >
              {role === 'admin' ? ui.chatAdminTag : ui.chatPlayerTag}
            </span>
          </div>
        </form>
      )}
    </section>
  );
};
