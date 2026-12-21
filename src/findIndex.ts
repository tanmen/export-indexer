import {Dirent, readdir} from "fs";
import {lstat, realpath, stat} from "fs/promises";
import {join, relative, resolve, sep} from "path";
import {glob} from "glob";

// Returns what glob 7 (the callback API) returned, which glob 14 does not:
// - sorted the way glob 7 sorted (localeCompare with 'en'); glob 14 does not sort
// - '/' separators; glob 14 uses '\' on Windows unless posix is set
// - a cwd that is a symbolic link (or a junction) is searched; glob 14 does not
//   descend into it when the pattern starts with '**', so pass its real path
// - a cwd that is not a directory rejects with ENOTDIR and a missing cwd gives
//   []; glob 14 gives [] for both
// - a directory that cannot be read rejects (glob 7's strict default); glob 14
//   skips it and returns the rest
// - a symbolic link to a directory gives the .index right under it, but is not
//   searched further; glob 14 does not look into it at all
// The last two come from watching the directories glob 14 reads.

// The readdir errors that glob 7 passed over, even with strict.
const passedOver = ['ENOTSUP', 'ENOTDIR', 'ENOENT', 'ELOOP', 'ENAMETOOLONG', 'UNKNOWN'];

const searchableCwd = async (cwd: string): Promise<string> => {
  const stats = await stat(cwd).catch(() => undefined);
  if (!stats) return cwd;
  if (!stats.isDirectory()) {
    const path = resolve(cwd);
    throw Object.assign(new Error(`ENOTDIR invalid cwd ${path}`), {code: 'ENOTDIR', path});
  }
  return realpath(cwd);
};

const toPosix = (path: string) => path.split(sep).join('/');

export const findIndex = async (cwd: string = process.cwd()): Promise<string[]> => {
  const root = await searchableCwd(cwd);
  let readError: NodeJS.ErrnoException | undefined;
  const links: string[] = [];
  const watchedReaddir = (
    path: string,
    options: {withFileTypes: true},
    cb: (er: NodeJS.ErrnoException | null, entries?: Dirent[]) => unknown
  ) => readdir(path, options, (er, entries) => {
    if (er && !passedOver.includes(er.code ?? '') && !readError) readError = er;
    for (const entry of entries ?? []) {
      if (entry.isSymbolicLink()) links.push(join(path, entry.name));
    }
    cb(er, entries);
  });

  const matches = await glob('**/.index', {cwd: root, posix: true, fs: {readdir: watchedReaddir}});
  if (readError) throw readError;

  const underLinks = await Promise.all(links
    .map(link => toPosix(relative(root, link)))
    // '**' skips names that start with '.', and so did glob 7.
    .filter(link => !link.split('/').some(name => name.startsWith('.')))
    .map(link => lstat(join(root, link, '.index')).then(() => `${link}/.index`, () => undefined)));

  return [...matches, ...underLinks.filter((match): match is string => match !== undefined)]
    .sort((a, b) => a.localeCompare(b, 'en'));
};
