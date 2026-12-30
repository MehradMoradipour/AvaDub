import { isYouTubeUrl } from '../shared/captions/transcript';
import type { RuntimeMessage } from '../shared/messages';
import { currentSettings, restrictLocalStorage } from './settings';
import { captureGeneration } from './state';

export async function notifyContentTab(tabId: number, msg: RuntimeMessage): Promise<void> {
  const generation = captureGeneration;
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // A closed or navigated tab has no overlay left to remove.
    if (msg.type === 'CONTENT_CLEAR_SUBTITLE') return;
    if (!(await restrictLocalStorage()) || generation !== captureGeneration) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      if (generation !== captureGeneration) return;
      await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      // Ignore protected tabs
    }
  }
}

export function getTabStreamId(tabId: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError || !id) {
        reject(new Error(chrome.runtime.lastError?.message || 'Failed to capture tab audio'));
      } else {
        resolve(id);
      }
    });
  });
}

export async function isYouTubeTab(tabId: number): Promise<boolean> {
  try {
    return isYouTubeUrl((await chrome.tabs.get(tabId)).url);
  } catch {
    return false;
  }
}

/** Asks the video page for its captions, unless the person wants the app to listen. */
export async function requestCaptions(tabId: number): Promise<void> {
  if (currentSettings.translationSourceMode === 'live-audio') return;
  const generation = captureGeneration;
  if (await isYouTubeTab(tabId)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['yt-bridge.js'],
        world: 'MAIN',
      });
    } catch {
      // Ignore restricted tabs
    }
  }
  if (generation !== captureGeneration) return;
  await notifyContentTab(tabId, {
    type: 'CONTENT_REQUEST_TRANSCRIPT',
    sourceLang: currentSettings.sourceLang,
  });
}
