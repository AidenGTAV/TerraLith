// ============================================================================
// STANDALONE HTML EXPORT UTILITY (SELF-CONTAINED + OPTIONAL EMBEDDED WORLD SAVE)
// ============================================================================

import { type SaveGameData } from './storage';

// Build HTML tag markers dynamically using String.fromCharCode(60) so the minified
// bundle inside #terralith-bundle never contains literal HTML comments or <script> tags.
const LT = String.fromCharCode(60);
const SAVE_HOOK_MARKER = `${LT}!--TERRALITH_SAVE_HOOK-->`;
const BUNDLE_SCRIPT_OPEN = `${LT}script id="terralith-bundle"`;
const MODULE_SCRIPT_OPEN = `${LT}script type="module"`;
const SCRIPT_CLOSE = `${LT}/script>`;

function stripExternalAndRuntimeMarkup(segment: string, stripAllScripts: boolean): string {
  const scriptPattern = stripAllScripts
    ? new RegExp(`${LT}script\\b[^>]*>[\\s\\S]*?${LT}\\/script>\\s*`, 'gi')
    : new RegExp(`${LT}script\\b[^>]*\\bsrc\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)[^>]*>[\\s\\S]*?${LT}\\/script>\\s*`, 'gi');

  let clean = segment
    .replace(new RegExp(`${LT}script id="terralith-embedded-save">[\\s\\S]*?${LT}\\/script>\\s*`, 'g'), '')
    .replace(scriptPattern, '')
    .replace(new RegExp(`${LT}link\\b[^>]*\\brel\\s*=\\s*(?:"modulepreload"|'modulepreload'|modulepreload)[^>]*>\\s*`, 'gi'), '')
    .replace(new RegExp(`${LT}base\\b[^>]*>\\s*`, 'gi'), '');

  if (stripAllScripts) {
    clean = clean.replace(new RegExp(`${LT}script\\b[^>]*>\\s*`, 'gi'), '');
  }
  return clean;
}

export function sanitizeStandaloneHtml(html: string): string {
  const bundleStart = html.indexOf(BUNDLE_SCRIPT_OPEN);
  if (bundleStart >= 0) {
    const bundleClose = html.indexOf(SCRIPT_CLOSE, bundleStart);
    if (bundleClose > bundleStart) {
      const bundleEnd = bundleClose + SCRIPT_CLOSE.length;
      const beforeBundle = stripExternalAndRuntimeMarkup(html.slice(0, bundleStart), true);
      const bundleTag = html.slice(bundleStart, bundleEnd);
      const afterBundle = stripExternalAndRuntimeMarkup(html.slice(bundleEnd), true);
      return `${beforeBundle}${bundleTag}${afterBundle}`;
    }
  }
  return stripExternalAndRuntimeMarkup(html, false);
}

export function injectSaveIntoStandaloneHtml(
  html: string,
  saveData: SaveGameData | null
): string {
  const stripped = sanitizeStandaloneHtml(html);

  if (!saveData) {
    return stripped;
  }

  // Escape HTML/script closing sequences and JS line terminators safely
  const safeJson = JSON.stringify(saveData)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const saveScript = `${LT}script id="terralith-embedded-save">window.__TERRALITH_EMBEDDED_SAVE__=${safeJson};${SCRIPT_CLOSE}\n  `;

  const bundleIdx = stripped.indexOf(BUNDLE_SCRIPT_OPEN);
  if (bundleIdx >= 0) {
    const prefix = stripped.slice(0, bundleIdx);
    const suffix = stripped.slice(bundleIdx);
    const hookIdx = prefix.indexOf(SAVE_HOOK_MARKER);
    if (hookIdx >= 0) {
      return `${prefix.slice(0, hookIdx)}${saveScript}${SAVE_HOOK_MARKER}${prefix.slice(hookIdx + SAVE_HOOK_MARKER.length)}${suffix}`;
    }
    return `${prefix}${saveScript}${suffix}`;
  }

  const hookIdx = stripped.indexOf(SAVE_HOOK_MARKER);
  if (hookIdx >= 0) {
    return `${stripped.slice(0, hookIdx)}${saveScript}${SAVE_HOOK_MARKER}${stripped.slice(hookIdx + SAVE_HOOK_MARKER.length)}`;
  }

  const moduleIdx = stripped.lastIndexOf(MODULE_SCRIPT_OPEN);
  if (moduleIdx >= 0) {
    return stripped.slice(0, moduleIdx) + saveScript + stripped.slice(moduleIdx);
  }

  const bodyEndIdx = stripped.lastIndexOf(`${LT}/body>`);
  if (bodyEndIdx >= 0) {
    return stripped.slice(0, bodyEndIdx) + saveScript + stripped.slice(bodyEndIdx);
  }

  return stripped + saveScript;
}

function serializeCurrentDocumentIfStandalone(): string | null {
  if (typeof document === 'undefined') return null;
  const bundleEl = document.getElementById('terralith-bundle');
  if (!bundleEl) return null;

  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  const rootEl = clone.querySelector('#root');
  if (rootEl) rootEl.innerHTML = '';
  clone.querySelectorAll('script').forEach((el) => {
    if (el.id !== 'terralith-bundle') el.remove();
  });
  clone.querySelectorAll('link[rel="modulepreload"], base').forEach((el) => el.remove());
  const body = clone.querySelector('body');
  if (body) body.setAttribute('data-state', 'title');
  return '<!doctype html>\n' + clone.outerHTML;
}

export async function exportStandaloneHtml(
  saveData: SaveGameData | null
): Promise<{ ok: boolean; filename: string; error?: string }> {
  const filename = saveData ? 'TerraLith-Welt.html' : 'TerraLith.html';
  try {
    let baseHtml = serializeCurrentDocumentIfStandalone();

    if (!baseHtml) {
      const candidates = ['./TerraVox.html', '/TerraVox.html'];
      for (const url of candidates) {
        try {
          const resp = await fetch(url, { cache: 'no-cache' });
          if (resp.ok) {
            const text = await resp.text();
            if (text.includes('id="terralith-bundle"')) {
              baseHtml = text;
              break;
            }
          }
        } catch {
          // Try next candidate
        }
      }
    }

    if (!baseHtml) {
      return {
        ok: false,
        filename,
        error: 'Standalone-HTML-Vorlage konnte nicht geladen werden.',
      };
    }

    const finalHtml = injectSaveIntoStandaloneHtml(baseHtml, saveData);
    const blob = new Blob([finalHtml], { type: 'text/html;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 5000);

    return { ok: true, filename };
  } catch (err) {
    return {
      ok: false,
      filename,
      error: err instanceof Error ? err.message : 'Unbekannter Export-Fehler',
    };
  }
}
