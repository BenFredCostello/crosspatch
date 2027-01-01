import baseUrl from '../words/base-words.txt?url';
import extraText from '../words/extra-words.txt?raw';
import { makeChecker } from './engine/dictionary';

let loading: Promise<(word: string) => boolean> | null = null;

/** Loads the word list once. If it fails, the next call tries again. */
export function loadWords(): Promise<(word: string) => boolean> {
  loading ??= fetch(baseUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`word list: ${r.status}`);
      return r.text();
    })
    .then((base) => makeChecker(base, extraText))
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}
