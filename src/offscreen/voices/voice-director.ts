import { AudioHistory } from '../../audio/audio-history';
import { SpeakerTracker } from '../../audio/speaker-tracker';
import { computeRms } from '../../audio/vad-chunker';
import { detectSpeakerGender } from '../../audio/voice-gender';
import { pickVoice, type VoiceGender, type VoicePool } from '../../shared/models/speaker-voices';
import type { SpeakerCount } from '../../shared/settings';
import type { SpeakerInfo } from '../../shared/types';

/** The voice of a line is chosen after this much of it was heard. */
export const DECIDE_MS = 1200;
/** Longer audio gives a better voice print to remember. */
const LEARN_MS = 2000;
const MIN_LEARN_MS = 900;
/** The sound of the tab arrives a little later than it plays. */
const CAPTURE_DELAY_MS = 80;
const QUIET_RMS = 0.002;
const MAX_PRINT_MS = 1500;
/** Between typical voices of men and women. */
const GENDER_BORDER_HZ = 160;
export const MAX_SPEAKERS = 3;
/** How many of the last lines decide whether a video has one or several speakers. */
const RECENT_LINES = 12;
const FIRST_LINES = 3;
/** The voice of a new speaker may still change until then. */
const SETTLED_LINES = 3;

export interface HeardLine {
  /** Clock times at which the line starts and ends in the video. */
  startMs: number;
  endMs: number;
  /** The captions mark another speaker here. */
  newSpeaker?: boolean;
}

interface CastMember {
  gender: VoiceGender;
  voiceId: string;
  pitches: number[];
}

interface VoiceDirectorOptions {
  /** Makes a voice print, or null while the speaker model is not ready. */
  makeVoicePrint: (pcm16k: Float32Array) => Promise<Float32Array | null>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function measurePitch(pcm16k: Float32Array): number | null {
  return detectSpeakerGender(pcm16k).f0Hz || null;
}

const toGender = (pitchHz: number): VoiceGender =>
  pitchHz < GENDER_BORDER_HZ ? 'male' : 'female';

/**
 * Listens to who speaks in the video and gives every person a voice of the dub.
 * Without the speaker model it still tells a male from a female voice by the pitch.
 */
export class VoiceDirector {
  private readonly history = new AudioHistory();
  private readonly tracker = new SpeakerTracker(MAX_SPEAKERS);
  private readonly cast = new Map<number, CastMember>();
  private readonly makeVoicePrint: VoiceDirectorOptions['makeVoicePrint'];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private pool: VoicePool = { female: [], male: [] };
  private count: SpeakerCount = 'auto';
  private heardLines = 0;
  /** Increases with every video, so a late answer does not count for the next one. */
  private videoNumber = 0;
  private recentVoices: string[] = [];
  private current: { speakerId: number | null; gender: VoiceGender; voiceId: string } | null = null;

  constructor(options: VoiceDirectorOptions) {
    this.makeVoicePrint = options.makeVoicePrint;
    this.now = options.now ?? (() => performance.now());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Forgets the people of the last video. */
  reset(): void {
    this.videoNumber += 1;
    this.history.clear();
    this.tracker.reset();
    this.cast.clear();
    this.heardLines = 0;
    this.recentVoices = [];
    this.current = null;
  }

  configure(pool: VoicePool, count: SpeakerCount): void {
    this.count = count;
    this.tracker.setLimit(count === 'auto' ? MAX_SPEAKERS : Number(count), count !== 'auto');
    this.dropMissing();
    if (JSON.stringify(pool) === JSON.stringify(this.pool)) return;
    this.pool = pool;
    const members = [...this.cast.values()];
    members.forEach((member, i) => {
      member.voiceId = pickVoice(
        pool,
        member.gender,
        members.slice(0, i).map(({ voiceId }) => voiceId)
      );
    });
    this.recentVoices = [];
    this.updateCurrent();
  }

  hear(pcm16k: Float32Array): void {
    this.history.push(pcm16k, this.now());
  }

  /** After a jump in the video, the old sound does not belong to the next line. */
  forgetSound(): void {
    this.history.clear();
  }

  get currentVoiceId(): string | null {
    return this.current?.voiceId ?? null;
  }

  get currentGender(): VoiceGender | null {
    return this.current?.gender ?? null;
  }

  /** Voices the next lines may need, the most likely one first. */
  getLikelyVoices(): string[] {
    const known = [...this.cast.values()].map(({ voiceId }) => voiceId);
    const voices = this.current ? [this.current.voiceId, ...known] : known;
    const expected = this.count === 'auto' ? (this.heardLines < 5 ? 2 : 1) : Number(this.count);
    const isPitchOnly = this.current !== null && known.length === 0;
    if (known.length < expected && !(isPitchOnly && expected === 1)) {
      voices.push(this.pool.female[0], this.pool.male[0]);
    }
    if (isPitchOnly) voices.push(...this.recentVoices);
    return [...new Set(voices)];
  }

  /** Whether to listen to the start of the line first, or to go on with the same voice. */
  mustListenFirst(line: HeardLine): boolean {
    if (!this.current) return true;
    if (this.count === '1') return false;
    if (this.count !== 'auto' || line.newSpeaker) return true;
    return this.heardLines < FIRST_LINES || new Set(this.recentVoices).size > 1;
  }

  /** Waits for the start of the line, then answers with the voice of the person speaking. */
  async chooseVoice(line: HeardLine): Promise<string | null> {
    const video = this.videoNumber;
    const pcm = await this.listen(line, DECIDE_MS);
    if (video !== this.videoNumber) return null;
    if (computeRms(pcm) < QUIET_RMS) return this.current?.voiceId ?? null;

    const print = await this.askForVoicePrint(pcm);
    if (video !== this.videoNumber) return null;
    const speaker = print && this.tracker.find(print);
    const member = speaker && this.cast.get(speaker.id);
    if (speaker && member) {
      this.current = { speakerId: speaker.id, gender: member.gender, voiceId: member.voiceId };
    } else {
      const pitch = measurePitch(pcm);
      if (pitch === null) return this.current?.voiceId ?? null;
      this.current = this.castByPitch(pitch, Boolean(print));
    }
    return this.current.voiceId;
  }

  /** Remembers who spoke the line. */
  async learn(line: HeardLine): Promise<void> {
    const video = this.videoNumber;
    const pcm = await this.listen(line, LEARN_MS);
    if (video === this.videoNumber) await this.learnFrom(pcm);
  }

  /** Recognizes and remembers the person in a finished piece of speech. */
  async identify(pcm16k: Float32Array): Promise<string | null> {
    await this.learnFrom(pcm16k.subarray(0, (LEARN_MS * 1.5 * 16000) / 1000));
    return this.current?.voiceId ?? null;
  }

  merge(a: number, b: number): boolean {
    if (!this.tracker.merge(a, b)) return false;
    this.dropMissing();
    if (this.current && !this.cast.has(this.current.speakerId ?? 0)) {
      this.current.speakerId = Math.min(a, b);
    }
    this.recentVoices = [];
    this.updateCurrent();
    return true;
  }

  /** People heard at least twice, so a cough or a laugh does not show up as a person. */
  getSpeakers(): SpeakerInfo[] {
    return this.tracker.speakers
      .filter(({ lines }) => lines > 1)
      .map(({ id }) => ({ id, isSpeaking: this.current?.speakerId === id }));
  }

  private async listen(line: HeardLine, durationMs: number): Promise<Float32Array> {
    const until = Math.min(line.startMs + durationMs, line.endMs);
    const waitMs = until + CAPTURE_DELAY_MS - this.now();
    if (waitMs > 0) await this.sleep(waitMs);
    return this.history.slice(line.startMs, until);
  }

  private async learnFrom(pcm: Float32Array): Promise<void> {
    if (pcm.length < (MIN_LEARN_MS * 16000) / 1000 || computeRms(pcm) < QUIET_RMS) return;
    const video = this.videoNumber;
    const pitch = measurePitch(pcm);
    const print = await this.askForVoicePrint(pcm);
    if (video !== this.videoNumber) return;

    if (print) {
      const speaker = this.tracker.learn(print);
      this.dropMissing();
      const member = this.cast.get(speaker.id);
      const pitches = [...(member?.pitches ?? []), ...(pitch === null ? [] : [pitch])];
      const median = pitches.sort((a, b) => a - b)[Math.floor(pitches.length / 2)];
      const gender = median === undefined ? (member?.gender ?? 'female') : toGender(median);
      if (!member || (member.gender !== gender && speaker.lines <= SETTLED_LINES)) {
        this.cast.delete(speaker.id);
        const taken = [...this.cast.values()].map(({ voiceId }) => voiceId);
        const voiceId = pickVoice(this.pool, gender, taken);
        this.cast.set(speaker.id, { gender, voiceId, pitches });
      } else {
        member.pitches = pitches;
      }
      this.current = { speakerId: speaker.id, ...this.cast.get(speaker.id)! };
    } else if (pitch !== null && !(this.count === '1' && this.heardLines >= SETTLED_LINES)) {
      this.current = this.castByPitch(pitch, false);
    }

    if (!this.current) return;
    this.heardLines += 1;
    this.recentVoices = [...this.recentVoices, this.current.voiceId].slice(-RECENT_LINES);
  }

  /** On a very busy computer the line goes on without a voice print. */
  private askForVoicePrint(pcm: Float32Array): Promise<Float32Array | null> {
    return Promise.race([this.makeVoicePrint(pcm), this.sleep(MAX_PRINT_MS).then(() => null)]);
  }

  /** `isNew` means that the model heard somebody who is not on the list yet. */
  private castByPitch(pitchHz: number, isNew: boolean) {
    const gender = toGender(pitchHz);
    const taken = isNew ? [...this.cast.values()].map(({ voiceId }) => voiceId) : [];
    return { speakerId: null, gender, voiceId: pickVoice(this.pool, gender, taken) };
  }

  private dropMissing(): void {
    const ids = this.tracker.speakers.map(({ id }) => id);
    for (const id of this.cast.keys()) if (!ids.includes(id)) this.cast.delete(id);
  }

  private updateCurrent(): void {
    if (!this.current) return;
    const { speakerId, gender } = this.current;
    const member = speakerId === null ? undefined : this.cast.get(speakerId);
    this.current = member
      ? { speakerId, gender: member.gender, voiceId: member.voiceId }
      : { speakerId: null, gender, voiceId: this.pool[gender][0] };
  }
}
