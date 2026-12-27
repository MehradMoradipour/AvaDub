/**
 * AvaDub YouTube MAIN-world passive transcript bridge.
 * Passively reads YouTube's own signed /api/timedtext responses so AvaDub can
 * pre-buffer 30–60s of full-sentence Persian dubbing with zero extra network auth issues.
 */
(() => {
  if (window.__avadubYtBridgeInstalled) return;
  window.__avadubYtBridgeInstalled = true;

  const transcriptCache = new Map(); // videoId -> { lang, rawJson, title }

  function getCurrentVideoId() {
    try {
      return new URLSearchParams(window.location.search).get('v') || '';
    } catch {
      return '';
    }
  }

  function getCurrentVideoTitle() {
    try {
      const player = document.getElementById('movie_player');
      const resp = player && typeof player.getPlayerResponse === 'function'
        ? player.getPlayerResponse()
        : window.ytInitialPlayerResponse;
      if (resp && resp.videoDetails && resp.videoDetails.title) {
        return String(resp.videoDetails.title);
      }
    } catch {
      // Ignore
    }
    return document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
  }

  function recordTimedText(rawUrl, responseText) {
    if (!rawUrl || !responseText || responseText.length < 40) return;
    if (!rawUrl.includes('/api/timedtext')) return;
    try {
      const u = new URL(rawUrl, window.location.origin);
      const vid = u.searchParams.get('v') || getCurrentVideoId();
      const lang = u.searchParams.get('lang') || 'en';
      if (!vid) return;
      // Only capture JSON3 responses
      if (!responseText.trim().startsWith('{')) return;

      const entry = {
        videoId: vid,
        lang,
        rawJson: responseText,
        title: getCurrentVideoTitle(),
      };
      transcriptCache.set(vid, entry);
      window.postMessage(
        {
          source: 'avadub-yt-bridge',
          type: 'TIMEDTEXT_CAPTURED',
          ...entry,
        },
        '*'
      );
    } catch {
      // Ignore malformed URLs
    }
  }

  // Passive XHR observer (YouTube player fetches timedtext via XHR)
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__avadubUrl = typeof url === 'string' ? url : String(url || '');
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__avadubUrl && this.__avadubUrl.includes('/api/timedtext')) {
      this.addEventListener('load', () => {
        try {
          if (typeof this.responseText === 'string') {
            recordTimedText(this.__avadubUrl, this.responseText);
          }
        } catch {
          // Ignore non-text XHR responses
        }
      });
    }
    return origSend.apply(this, args);
  };

  // Passive fetch observer as secondary hook
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        if (reqUrl.includes('/api/timedtext')) {
          res.clone().text().then((txt) => recordTimedText(reqUrl, txt)).catch(() => {});
        }
      } catch {
        // Ignore
      }
      return res;
    };
  }

  // Respond to transcript requests from AvaDub's isolated content script
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'avadub-content') return;
    if (event.data.type !== 'REQUEST_TRANSCRIPT') return;

    const vid = getCurrentVideoId();
    if (!vid) return;

    const cached = transcriptCache.get(vid);
    if (cached) {
      window.postMessage(
        {
          source: 'avadub-yt-bridge',
          type: 'TIMEDTEXT_CAPTURED',
          ...cached,
          title: getCurrentVideoTitle() || cached.title,
        },
        '*'
      );
      return;
    }

    // Trigger YouTube's own caption loader and prefer source language (default 'en')
    try {
      const player = document.getElementById('movie_player');
      if (player && typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }
      if (player && typeof player.setOption === 'function') {
        const prefLang = (event.data.lang && event.data.lang !== 'auto') ? String(event.data.lang) : 'en';
        player.setOption('captions', 'track', { languageCode: prefLang });
      }
      const ccBtn = document.querySelector('.ytp-subtitles-button');
      if (ccBtn) {
        const wasOn = ccBtn.getAttribute('aria-pressed') === 'true';
        if (!wasOn) {
          ccBtn.click();
        } else {
          // Cycle off -> on quickly to trigger a fresh timedtext XHR for current video
          ccBtn.click();
          window.setTimeout(() => ccBtn.click(), 180);
        }
      }
    } catch {
      // Ignore if player controls aren't ready
    }
  });
})();
