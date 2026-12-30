import {
  SESSION_LOG_STORAGE_KEY,
  type SessionRecord,
  upsertSession,
} from '../shared/logs/session-log';
import {
  getLogFileName,
  TRANSLATION_LOG_STORAGE_KEY,
  type TranslationLog,
} from '../shared/logs/translation-log';
import type { SubtitlePayload } from '../shared/types';
import { restrictLocalStorage } from './settings';

const SUBTITLES_KEY = 'avadub_session_subtitles_v1';

/** The lines of the running or last dub, for the export. */
export let sessionSubtitles: SubtitlePayload[] = [];

export async function restoreSubtitles(): Promise<void> {
  const stored = await chrome.storage.session.get(SUBTITLES_KEY);
  sessionSubtitles = (stored[SUBTITLES_KEY] as SubtitlePayload[] | undefined) ?? [];
}

export function storeSubtitles(subtitles: SubtitlePayload[]): void {
  sessionSubtitles = subtitles;
  void chrome.storage.session.set({ [SUBTITLES_KEY]: subtitles });
}

let sessionLogWrite: Promise<void> = Promise.resolve();

export function saveSessionRecord(record: SessionRecord): void {
  sessionLogWrite = sessionLogWrite
    .then(async () => {
      if (!(await restrictLocalStorage())) return;
      const stored = await chrome.storage.local.get(SESSION_LOG_STORAGE_KEY);
      const list = (stored[SESSION_LOG_STORAGE_KEY] as SessionRecord[] | undefined) ?? [];
      await chrome.storage.local.set({
        [SESSION_LOG_STORAGE_KEY]: upsertSession(list, record),
      });
    })
    .catch((err) => {
      console.warn('[AvaDub] Could not save the session record', err);
    });
}

/** Keeps the last log for the model comparison and writes it to the download folder. */
export async function saveTranslationLog(log: TranslationLog): Promise<void> {
  if (!(await restrictLocalStorage())) return;
  await chrome.storage.local.set({ [TRANSLATION_LOG_STORAGE_KEY]: log });
  // The settings page asks for this permission when developer mode is switched on
  if (!(await chrome.permissions.contains({ permissions: ['downloads'] }))) return;
  await chrome.downloads.download({
    url: `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(log, null, 2))}`,
    filename: getLogFileName(log),
    conflictAction: 'uniquify',
    saveAs: false,
  });
}
