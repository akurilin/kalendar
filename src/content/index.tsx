import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ContentMessage } from '../shared/types';
import { initGmailComposeTracker } from './gmailBridge';
import { KalendarOverlay } from './KalendarOverlay';
import stylesText from './styles.css?inline';

const HOST_ID = 'kalendar-ext-shadow-host';

function mount(): void {
  // Replace any stale overlay left over from an earlier extension reload
  document.getElementById(HOST_ID)?.remove();

  initGmailComposeTracker();

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = stylesText;
  shadow.appendChild(styleEl);

  const container = document.createElement('div');
  shadow.appendChild(container);

  // Stop key events inside our Shadow DOM from bubbling into Gmail's global shortcut handlers (e, r, j, k)
  const blockPageShortcuts = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') {
      e.stopPropagation();
    }
  };
  container.addEventListener('keydown', blockPageShortcuts);
  container.addEventListener('keypress', blockPageShortcuts);
  container.addEventListener('keyup', blockPageShortcuts);

  let controls: { toggle: () => void; open: () => void } | null = null;
  let pendingAction: ContentMessage['type'] | null = null;

  chrome.runtime.onMessage.addListener((message: ContentMessage) => {
    if (!controls) {
      pendingAction = message.type;
      return;
    }
    if (message.type === 'TOGGLE_PANEL') controls.toggle();
    else if (message.type === 'OPEN_PANEL') controls.open();
  });

  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <KalendarOverlay
        onRegisterExternalControls={(c) => {
          controls = c;
          if (pendingAction === 'OPEN_PANEL') c.open();
          else if (pendingAction === 'TOGGLE_PANEL') c.toggle();
          pendingAction = null;
        }}
      />
    </React.StrictMode>
  );
}

mount();
