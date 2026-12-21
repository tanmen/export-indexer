import {realpath, stat} from "fs/promises";
import {resolve} from "path";
import {glob} from "glob";

// Returns what glob 7 (the callback API) returned, which glob 14 does not:
// - sorted the way glob 7 sorted (localeCompare with 'en'); glob 14 does not sort
// - '/' separators; glob 14 uses '\' on Windows unless posix is set
// - a cwd that is a symbolic link (or a junction) is searched; glob 14 does not
//   descend into it when the pattern starts with '**', so pass its real path
// - a cwd that is not a directory rejects with ENOTDIR and a missing cwd gives
//   []; glob 14 gives [] for both
const searchableCwd = async (cwd: string): Promise<string> => {
  const stats = await stat(cwd).catch(() => undefined);
  if (!stats) return cwd;
  if (!stats.isDirectory()) {
    const path = resolve(cwd);
    throw Object.assign(new Error(`ENOTDIR invalid cwd ${path}`), {code: 'ENOTDIR', path});
  }
  return realpath(cwd);
};

export const findIndex = async (cwd: string = process.cwd()): Promise<string[]> => {
  const matches = await glob('**/.index', {cwd: await searchableCwd(cwd), posix: true});
  return matches.sort((a, b) => a.localeCompare(b, 'en'));
};
