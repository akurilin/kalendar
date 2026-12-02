/**
 * Tracks the user's active Gmail compose/reply contenteditable textbox and caret
 * position so clicking inside Kalendar's Shadow DOM overlay can still insert text
 * cleanly at the exact cursor position (preserving Gmail undo + draft autosave).
 */

let lastComposeEl: HTMLElement | null = null;
let lastRange: Range | null = null;

export function isGmailPage(): boolean {
  return window.location.hostname === 'mail.google.com';
}

function isComposeTextbox(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (!el.isContentEditable) return false;
  const role = el.getAttribute('role');
  if (role === 'textbox') return true;
  // Gmail compose body also uses aria-label="Message Body" or class "editable"
  if (el.getAttribute('aria-label')?.toLowerCase().includes('message body')) return true;
  return false;
}

function captureSelectionIfInCompose(): void {
  const active = document.activeElement;
  if (!isComposeTextbox(active)) return;
  lastComposeEl = active;

  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const r = sel.getRangeAt(0);
    if (active.contains(r.commonAncestorContainer)) {
      lastRange = r.cloneRange();
    }
  }
}

export function initGmailComposeTracker(): () => void {
  if (!isGmailPage()) return () => {};

  const onFocusIn = (e: FocusEvent) => {
    if (isComposeTextbox(e.target)) {
      lastComposeEl = e.target;
      captureSelectionIfInCompose();
    }
  };

  const onSelectionActivity = () => {
    captureSelectionIfInCompose();
  };

  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('keyup', onSelectionActivity, true);
  document.addEventListener('mouseup', onSelectionActivity, true);

  return () => {
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('keyup', onSelectionActivity, true);
    document.removeEventListener('mouseup', onSelectionActivity, true);
  };
}

function findVisibleComposeBox(): HTMLElement | null {
  if (lastComposeEl && document.contains(lastComposeEl) && lastComposeEl.offsetParent !== null) {
    return lastComposeEl;
  }

  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      'div[role="textbox"][contenteditable="true"], div[aria-label="Message Body"][contenteditable="true"]'
    )
  ).filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 24);

  if (candidates.length === 0) return null;
  // Prefer the last visible compose box (usually the active reply or newest draft)
  return candidates[candidates.length - 1];
}

export function insertTextIntoGmail(text: string): boolean {
  const target = findVisibleComposeBox();
  if (!target) return false;

  target.focus();

  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    if (lastRange && target.contains(lastRange.commonAncestorContainer)) {
      sel.addRange(lastRange);
    } else {
      const range = document.createRange();
      const footerMarker = target.querySelector('.gmail_signature, .gmail_quote, .gmail_attr');
      if (footerMarker) {
        range.setStartBefore(footerMarker);
      } else {
        range.selectNodeContents(target);
      }
      range.collapse(false);
      sel.addRange(range);
    }
  }

  // execCommand('insertText') preserves Gmail's native undo stack and triggers draft autosave
  const inserted = document.execCommand('insertText', false, text);
  if (!inserted) {
    // Fallback: insert text node directly and fire input event
    const selNow = window.getSelection();
    if (selNow && selNow.rangeCount > 0) {
      const range = selNow.getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      selNow.removeAllRanges();
      selNow.addRange(range);
    } else {
      target.appendChild(document.createTextNode(text));
    }
  }

  target.dispatchEvent(new Event('input', { bubbles: true }));
  captureSelectionIfInCompose();
  return true;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for restricted clipboard contexts
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}
