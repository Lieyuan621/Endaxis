import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const tool = import.meta.dirname;
const indexFile = path.join(tool, 'analysis', 'corpus.json');
const read = p => fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const digest = text => createHash('sha256').update(text).digest('hex');

function projects(root) {
  if (!root)
    throw Error('Set ENDAXIS_PUBLIC_INPUT or ENDAXIS_LOCAL_INPUT for the selected manifest');
  const files = fs.statSync(root).isDirectory()
    ? fs
        .readdirSync(root, { withFileTypes: true })
        .filter(f => f.isFile() && /\.json$/i.test(f.name) && f.name !== 'manifest.json')
        .map(f => path.join(root, f.name))
        .sort()
    : [root];
  return new Map(
    files.map(file => {
      const data = read(file);
      return [digest(data), data];
    }),
  );
}

// 清单只记录内容摘要和项目内的索引，路径仅在本次调用中传递。
async function loadCorpus(input, manifest) {
  let selection = [];
  if (manifest) {
    const raw = JSON.parse(read(manifest));
    if (!Array.isArray(raw)) throw Error('Expected an array in the corpus manifest');
    selection = raw.map(({ i, index, local, digest }, pos) => {
      if (
        pos !== i ||
        !Number.isSafeInteger(index) ||
        index < 0 ||
        typeof local !== 'boolean' ||
        !/^[a-f0-9]{64}$/.test(digest)
      )
        throw Error('Invalid corpus entry ' + pos);
      return { i, index, local, digest };
    });
  } else {
    const { parseProjectDocument } = await import('./compiled/checks.mjs');
    const source = input ?? path.join(tool, 'examples', 'Endaxis_Kernel.json');
    for (const [digest, data] of projects(source)) {
      const parsed = parseProjectDocument(data);
      if (!parsed.ok)
        throw Error(
          'Cannot parse project ' +
            digest.slice(0, 12) +
            ' in input. Use a directory containing only Endaxis projects.',
        );
      for (const index of parsed.value.scenarios.keys())
        selection.push({ i: selection.length, index, local: true, digest });
    }
  }
  if (!selection.length) throw Error('No scenarios in corpus');
  return selection;
}

export async function indexCorpus(input, manifest) {
  const selection = await loadCorpus(input, manifest);
  fs.writeFileSync(indexFile, JSON.stringify(selection, null, 2) + '\n');
}

let cachedIndex;
export function corpus() {
  return (cachedIndex ??= JSON.parse(read(indexFile)));
}

const libraries = new Map();
export function getFixtures(selection, entries = corpus()) {
  return selection.map(i => {
    const entry = entries[i];
    if (entry?.i !== i) throw Error('Mismatched test case ' + i);
    const source = entry.local ? process.env.ENDAXIS_LOCAL_INPUT : process.env.ENDAXIS_PUBLIC_INPUT;
    if (!libraries.has(source)) libraries.set(source, projects(source));
    const data = libraries.get(source).get(entry.digest);
    if (data === undefined) throw Error('Missing source for case ' + i + ' (' + entry.digest + ')');
    return { ...entry, data };
  });
}
