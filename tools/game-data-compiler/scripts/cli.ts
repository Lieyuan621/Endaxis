import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function isMain(url: string): boolean {
  return !!process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === url;
}
