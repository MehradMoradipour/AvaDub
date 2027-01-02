import { describe, expect, it } from 'vitest';
import { toMimicSounds } from '../src/engines/local/mimic-voice';

describe('Voice from Mimic 3', () => {
  it('counts the sounds with the table of the voice', () => {
    // ^ s a l ˈ ɑː m . $ with a pause after each sound, as Piper writes it
    const piper = [1, 0, 31, 0, 14, 0, 24, 0, 120, 0, 51, 0, 122, 0, 25, 0, 10, 0, 2];
    expect(toMimicSounds(piper)).toEqual([1, 0, 25, 0, 9, 0, 18, 0, 6, 0, 31, 0, 36, 0, 19, 0, 4, 0, 2]);
  });

  it('ends every line with a full stop and never leaves its table', () => {
    const everySound = Array.from({ length: 166 }, (_, id) => [id, 0]).flat();
    const sounds = toMimicSounds([1, 0, ...everySound.slice(6), 2]);
    expect(sounds.slice(-4)).toEqual([0, 4, 0, 2]);
    expect(Math.max(...sounds)).toBe(36);
    for (const [i, id] of sounds.entries()) expect(id === 0 && sounds[i + 1] === 0).toBe(false);
  });
});
