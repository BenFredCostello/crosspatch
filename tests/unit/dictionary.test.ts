import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeChecker } from '../../src/engine/dictionary';

const isWord = makeChecker(readFileSync('words/base-words.txt', 'utf8'), readFileSync('words/extra-words.txt', 'utf8'));

describe('word list', () => {
  it.each(['COLOUR', 'COLOR', 'REALISE', 'REALIZE', 'CENTRE', 'CENTER', 'GREY', 'GRAY', 'TRAVELLING', 'TRAVELING',
    'ORGANISATION', 'FAVOURITES', 'MUM', 'KUMARA', 'WHANAU', 'JANDALS', 'QI', 'aa', 'zoos'])('accepts %s', (w) => {
    expect(isWord(w)).toBe(true);
  });
  it.each(['KITX', 'ZZZ', 'A', '', 'LONDON', 'DON’T', 'CAT\nDOG', '#', 'EXTRA ALLOWED WORDS', 'TH'])('rejects %j', (w) => {
    expect(isWord(w)).toBe(false);
  });
});
