// Hilfen, um Projektinhalte in eine Arbeitskopie zu schreiben und dabei die erwarteten Hashes mitzuführen.
import * as path from 'node:path';
import type { Repo } from './engine.ts';
import {
  BIG,
  GITATTRIBUTES,
  GITIGNORE,
  P_BAUGRUPPE,
  P_BOARD,
  P_DATENBLATT,
  P_DECKEL,
  P_GEHAEUSE,
  SMALL,
  baseModel,
  boardText,
  sha256,
  writeFileEnsured,
} from './fixtures.ts';
import type { Manifest } from './harness.ts';
import { type Model, serializeModel } from './model.ts';

export function isLfsPath(rel: string): boolean {
  return /\.(step|stp|stl|pdf|bin)$/i.test(rel);
}

/** Schreibt eine Datei in die Arbeitskopie und merkt sich ihren erwarteten Hash. */
export async function put(repo: Repo, man: Manifest, rel: string, data: Buffer | string): Promise<string> {
  await writeFileEnsured(path.join(repo.dir, rel), data);
  const sha = sha256(data);
  man[rel] = { sha, lfs: isLfsPath(rel) };
  return sha;
}

/** Schreibt das Modell in Normalform (so wie die App es täte) und merkt sich die Hashes. */
export async function putModel(repo: Repo, man: Manifest, model: Model): Promise<void> {
  for (const [rel, text] of Object.entries(serializeModel(model))) {
    await writeFileEnsured(path.join(repo.dir, rel), text);
    man[rel] = { sha: sha256(text), lfs: false };
  }
}

/** Erwartete Hashes der Modelldateien, ohne zu schreiben (für die Seite, die nur empfängt). */
export function expectModel(man: Manifest, model: Model): void {
  for (const [rel, text] of Object.entries(serializeModel(model))) man[rel] = { sha: sha256(text), lfs: false };
}

/** Grundausstattung eines Projekts: Regeln, Modell, drei große Dateien, eine Textdatei. */
export async function seedProject(repo: Repo, man: Manifest, set: 'big' | 'small', name?: string): Promise<Model> {
  await put(repo, man, '.gitattributes', GITATTRIBUTES);
  await put(repo, man, '.gitignore', GITIGNORE);
  const model = baseModel(name);
  await putModel(repo, man, model);
  if (set === 'big') {
    await put(repo, man, P_GEHAEUSE, BIG.gehaeuse(1).bytes);
    await put(repo, man, P_DECKEL, BIG.deckel(1).bytes);
    await put(repo, man, P_DATENBLATT, BIG.datenblatt().bytes);
    await put(repo, man, P_BAUGRUPPE, BIG.baugruppe().bytes);
  } else {
    await put(repo, man, P_GEHAEUSE, SMALL.gehaeuse(1).bytes);
    await put(repo, man, P_DECKEL, SMALL.deckel(1).bytes);
    await put(repo, man, P_DATENBLATT, SMALL.datenblatt(1).bytes);
  }
  await put(repo, man, P_BOARD, boardText(1));
  return model;
}

export function lfsPaths(man: Manifest): string[] {
  return Object.keys(man).filter((p) => man[p]!.lfs);
}

export function lfsOids(man: Manifest): string[] {
  return lfsPaths(man).map((p) => man[p]!.sha);
}
