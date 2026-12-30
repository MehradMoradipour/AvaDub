import { getTranslations } from '../../shared/i18n';
import { SESSION_LOG_STORAGE_KEY, type SessionRecord } from '../../shared/logs/session-log';
import { sessionForExport } from '../../shared/logs/support-report';
import { describeStatus } from '../../shared/status-text';
import { getToday, renderLive, saveFile } from '../common/live';
import { element, hasChanged, onClick, run, showNote, text } from '../common/page';
import { store } from '../common/store';
import { byId } from '../common/ui';

const LOG_LINES = 60;

export function renderActivity(): void {
  const { settings, state } = store;
  const t = text();
  const language = settings.uiLanguage;
  const telemetry = state?.telemetry;
  const isWorking = Boolean(state?.isRunning || state?.isDownloading);

  byId('activity-text').textContent = isWorking
    ? describeStatus(state, getTranslations(language), language)
    : t.idle;
  byId('stop').hidden = !isWorking;
  byId('play-example').hidden = isWorking;
  renderLive();

  const speaker = telemetry?.detectedGender;
  const isHeard = isWorking && (speaker === 'male' || speaker === 'female');
  byId('speaker-row').hidden = !settings.autoGenderVoice;
  byId('speaker').textContent = !isHeard ? '–' : speaker === 'male' ? t.male : t.female;
}

export function renderUsage(): void {
  const t = text();
  const usage = store.state?.apiUsage;
  const language = store.settings.uiLanguage;
  byId('usage-session').textContent = (usage?.requestsSession ?? 0).toLocaleString(language);
  byId('usage-minute').textContent = (usage?.requestsLastMin ?? 0).toLocaleString(language);
  const seconds = Math.ceil(((usage?.cooldownUntilMs ?? 0) - Date.now()) / 1000);
  byId('usage-limit').textContent = usage?.dailyLimitHit
    ? usage.autoFallbackActive
      ? t.usageLocalVoice
      : t.usageLimit
    : seconds > 0
      ? t.usagePause.replace('{seconds}', seconds.toLocaleString(language))
      : '';
}

export function renderLog(): void {
  const logs = store.state?.logs ?? [];
  const list = byId('log');
  if (!hasChanged(list, logs.length, logs.at(-1)?.ts)) return;
  const lines = logs
    .slice(-LOG_LINES)
    .reverse()
    .map(({ ts, level, scope, message, data }) => {
      const time = new Date(ts).toISOString().slice(11, 19);
      const details = Object.entries(data ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ` ${key}=${value}`)
        .join('');
      return element('div', level, `${time}  ${scope}  ${message}${details}`);
    });
  list.replaceChildren(...lines);
  if (lines.length === 0) {
    const empty = element('div', '', text().logEmpty);
    empty.dir = 'auto';
    list.append(empty);
  }
}

async function saveSessions(): Promise<void> {
  const stored = await chrome.storage.local.get(SESSION_LOG_STORAGE_KEY);
  const sessions = (stored[SESSION_LOG_STORAGE_KEY] as SessionRecord[] | undefined) ?? [];
  if (sessions.length === 0) {
    showNote(text().noSessions);
    return;
  }
  const content = JSON.stringify(sessions.map(sessionForExport), null, 2);
  saveFile(content, 'application/json', `avadub-sessions-${getToday()}.json`);
}

export function bindActivity(): void {
  onClick('stop', async () => {
    if (store.state?.isDownloading) await run({ type: 'AVADUB_CANCEL_DOWNLOAD' });
    await run({ type: 'AVADUB_STOP' });
  });
  onClick('save-sessions', saveSessions);
  onClick('clear-log', async () => {
    if (await run({ type: 'AVADUB_CLEAR_LOGS' })) showNote(text().logCleared);
  });
}
