/**
 * AvaDub YouTube MAIN-world passive transcript bridge.
 * Passively reads YouTube's own signed /api/timedtext responses so AvaDub can
 * pre-buffer 30–60s of full-sentence Persian dubbing with zero extra network auth issues.
 */
(() => {
  if (window.__avadubYtBridgeInstalled) return;
  window.__avadubYtBridgeInstalled = true;

  const transcriptCache = new Map(); // `${videoId}:${lang}` & `${videoId}:latest`
  let request = null;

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
      const resp =
        player && typeof player.getPlayerResponse === 'function'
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

  function emitEntry(entry) {
    if (!request || request.videoId !== entry.videoId || getCurrentVideoId() !== entry.videoId) return;
    window.postMessage(
      {
        source: 'avadub-yt-bridge',
        type: 'TIMEDTEXT_CAPTURED',
        nonce: request.nonce,
        ...entry,
        title: getCurrentVideoTitle() || entry.title,
      },
      window.location.origin
    );
  }

  function recordTimedText(rawUrl, responseText) {
    if (!rawUrl || !responseText || responseText.length < 40 || responseText.length > 8_000_000) return;
    if (!rawUrl.includes('/api/timedtext')) return;
    try {
      const u = new URL(rawUrl, window.location.origin);
      if (u.origin !== window.location.origin || u.pathname !== '/api/timedtext') return;
      const vid = u.searchParams.get('v') || getCurrentVideoId();
      const lang = (u.searchParams.get('lang') || 'en').toLowerCase();
      if (!vid || vid !== getCurrentVideoId()) return;
      if (!responseText.trim().startsWith('{')) return;

      const entry = {
        videoId: vid,
        lang,
        rawJson: responseText,
        title: getCurrentVideoTitle(),
      };
      transcriptCache.set(`${vid}:${lang}`, entry);
      transcriptCache.set(`${vid}:latest`, entry);
      while (transcriptCache.size > 8) transcriptCache.delete(transcriptCache.keys().next().value);
      emitEntry(entry);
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
        const reqUrl =
          typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        if (reqUrl.includes('/api/timedtext')) {
          res
            .clone()
            .text()
            .then((txt) => recordTimedText(reqUrl, txt))
            .catch(() => {});
        }
      } catch {
        // Ignore
      }
      return res;
    };
  }

  function triggerCaptionTrackLoad(prefLang) {
    try {
      const player = document.getElementById('movie_player');
      if (player && typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }

      const selectTrack = () => {
        try {
          if (!player || typeof player.getOption !== 'function') return false;
          const tracks = player.getOption('captions', 'tracklist');
          if (!Array.isArray(tracks) || tracks.length === 0) return false;
          const match =
            prefLang === 'auto'
              ? tracks.find((t) => t.kind !== 'asr') || tracks[0]
              : tracks.find(
                  (t) =>
                    String(t.languageCode || '').toLowerCase().startsWith(prefLang) &&
                    t.kind !== 'asr'
                ) ||
                tracks.find((t) =>
                  String(t.languageCode || '').toLowerCase().startsWith(prefLang)
                ) ||
                tracks[0];
          if (match && typeof player.setOption === 'function') {
            player.setOption('captions', 'track', {});
            window.setTimeout(() => {
              try {
                player.setOption('captions', 'track', match);
              } catch {}
            }, 80);
            return true;
          }
        } catch {}
        return false;
      };

      const ccBtn = document.querySelector('.ytp-subtitles-button');
      if (ccBtn) {
        const wasOn = ccBtn.getAttribute('aria-pressed') === 'true';
        if (!wasOn) {
          ccBtn.click();
        } else {
          ccBtn.click();
          window.setTimeout(() => ccBtn.click(), 160);
        }
      }

      // After captions module activates, force-select the preferred source language (e.g. 'en' instead of regional 'de')
      window.setTimeout(() => {
        if (!selectTrack()) {
          window.setTimeout(selectTrack, 650);
        }
      }, 300);
    } catch {
      // Ignore if player controls aren't ready
    }
  }

  // Respond to transcript requests from AvaDub's isolated content script
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin ||
        !event.data || event.data.source !== 'avadub-content') return;
    const { type, nonce, lang } = event.data;
    if (type !== 'REQUEST_TRANSCRIPT' || typeof nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(nonce) ||
        typeof lang !== 'string' || !/^(auto|[a-z]{2}|prs)$/.test(lang)) return;

    const vid = getCurrentVideoId();
    if (!vid) return;
    request = { videoId: vid, nonce };
    const rawPref = lang;
    // YouTube labels both Iranian Persian and Dari tracks under 'fa'
    const prefLang = rawPref === 'prs' ? 'fa' : rawPref;

    if (prefLang !== 'auto') {
      const exactCached =
        transcriptCache.get(`${vid}:${prefLang}`) ||
        Array.from(transcriptCache.entries()).find(
          ([k]) => k.startsWith(`${vid}:${prefLang}`)
        )?.[1];
      if (exactCached) {
        emitEntry(exactCached);
        return;
      }
    }

    const anyCached = transcriptCache.get(`${vid}:latest`);
    if (anyCached && prefLang === 'auto') {
      emitEntry(anyCached);
      return;
    }

    triggerCaptionTrackLoad(prefLang);
  });
})();
