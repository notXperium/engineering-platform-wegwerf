import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portabilityProblems } from '../src/portable.ts';

const kinds = (paths: string[]): string[] => portabilityProblems(paths).map((p) => p.kind).sort();

test('unauffällige Namen ergeben keine Meldung', () => {
  assert.deepEqual(kinds(['files/mechanical/gehaeuse.step', 'files/documentation/Datenblatt Rev 2 (final).pdf', 'files/documentation/Gehäuse-Übersicht.txt'.normalize('NFC')]), []);
});

test('Groß-/Kleinschreibung: Dateien und Ordner', () => {
  assert.deepEqual(kinds(['a/Notiz.txt', 'a/notiz.txt']), ['gleich-bis-auf-schreibweise']);
  const dirs = portabilityProblems(['Docs/a.txt', 'docs/b.txt']);
  assert.deepEqual(dirs.map((p) => [p.kind, p.paths]), [['gleich-bis-auf-schreibweise', ['Docs/', 'docs/']]]);
});

test('Umlaut in NFC und NFD: derselbe Name in zwei Schreibweisen', () => {
  const nfc = 'a/Gehäuse.txt'.normalize('NFC');
  const nfd = nfc.normalize('NFD');
  assert.notEqual(nfc, nfd);
  assert.deepEqual(kinds([nfc, nfd]), ['gleich-bis-auf-schreibweise', 'nicht-NFC']);
  assert.deepEqual(kinds([nfd]), ['nicht-NFC']);
});

test('unter Windows verbotene Namen', () => {
  assert.deepEqual(kinds(['a:b.txt']), ['windows-zeichen']);
  assert.deepEqual(kinds(['x/CON.txt']), ['windows-name']);
  assert.deepEqual(kinds(['x/nul']), ['windows-name']);
  assert.deepEqual(kinds(['x/ende.']), ['endet-auf-punkt-oder-leerzeichen']);
  assert.deepEqual(kinds(['x/ende ']), ['endet-auf-punkt-oder-leerzeichen']);
  assert.deepEqual(kinds(['x/' + 'ä'.repeat(130) + '.txt']), ['namensteil-zu-lang']);
  assert.deepEqual(kinds(['x/'.repeat(100) + 'y.txt']), ['pfad-lang']);
});
