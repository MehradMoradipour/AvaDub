/**
 * Haaniye was trained with Mimic 3, the predecessor of Piper. Its model takes the same sounds,
 * but counts them with its own table of 37 symbols.
 */

/** The position of a symbol is its number in the model (tokens.txt next to the model file). */
const MIMIC_SYMBOLS = [...'_^$,.#ˈˌ1abdefhijklmnopqrstuvxzɑɡʃʒʔː'];
const [PAD, , END] = MIMIC_SYMBOLS.keys();
const FULL_STOP = MIMIC_SYMBOLS.indexOf('.');

/** Numbers of Piper (`phoneme_id_map` in every Piper voice) and the symbol for the same sound. */
const PIPER_SOUNDS: Record<number, string> = {
  0: '_', 1: '^', 2: '$', 3: '#', 4: '.', 8: ',', 10: '.', 11: ',', 12: ',', 13: '.',
  14: 'a', 15: 'b', 17: 'd', 18: 'e', 19: 'f', 20: 'h', 21: 'i', 22: 'j', 23: 'k', 24: 'l',
  25: 'm', 26: 'n', 27: 'o', 28: 'p', 29: 'q', 30: 'r', 31: 's', 32: 't', 33: 'u', 34: 'v',
  35: 'v', 36: 'x', 38: 'z', 39: 'a', 50: 'a', 51: 'ɑ', 52: 'ɑ', 59: 'e', 61: 'e', 66: 'ɡ',
  68: 'q', 74: 'i', 88: 'r', 92: 'r', 96: 'ʃ', 100: 'u', 108: 'ʒ', 109: 'ʔ', 120: 'ˈ',
  121: 'ˌ', 122: 'ː', 127: 'x', 131: '1', 154: 'ɡ',
};

/** Writes the sounds of a line, as Piper counts them, with the numbers of a Mimic 3 voice. */
export function toMimicSounds(piperIds: number[]): number[] {
  const sounds: number[] = [];
  for (const id of piperIds) {
    const number = MIMIC_SYMBOLS.indexOf(PIPER_SOUNDS[id] ?? '');
    // A sound that the voice does not know is left out together with the pause after it
    if (number < 0 || (number === PAD && sounds.at(-1) === PAD)) continue;
    // Without a full stop, the voice swallows the last word
    if (number === END && sounds.at(-2) !== FULL_STOP) sounds.push(FULL_STOP, PAD);
    sounds.push(number);
  }
  return sounds;
}
