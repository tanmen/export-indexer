import {execFileSync} from "child_process";
import {chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "fs";
import {tmpdir, userInfo} from "os";
import path from "path";
import {findIndex} from "../findIndex";

// The fs module object itself, which findIndex and glob read readdir from.
const nodeFs: typeof import("fs") = require("fs");

const touch = (file: string) => {
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, '');
};
// 'junction' lets Windows create it without admin rights; elsewhere it is ignored.
const linkDir = (target: string, link: string) => symlinkSync(target, link, 'junction');

// Takes away the right to list the directory (reading the files in it still works on Windows).
const denyListing = (dir: string) => process.platform === 'win32'
  ? execFileSync('icacls', [dir, '/deny', `${userInfo().username}:(RD)`])
  : chmodSync(dir, 0o000);
const allowListing = (dir: string) => process.platform === 'win32'
  ? execFileSync('icacls', [dir, '/remove:d', userInfo().username])
  : chmodSync(dir, 0o755);

// root (in a container, say) can list any directory, so the tests that need a
// directory it cannot list are skipped there, and counted as skipped.
const listingCanBeDenied = (() => {
  const probe = mkdtempSync(path.join(tmpdir(), 'export-indexer-probe-'));
  try {
    denyListing(probe);
    try {
      readdirSync(probe);
      return false;
    } catch {
      return true;
    } finally {
      allowListing(probe);
    }
  } finally {
    rmSync(probe, {recursive: true, force: true});
  }
})();
const testWithDeniedListing = listingCanBeDenied ? test : test.skip;

describe('findIndex', () => {
  test('find', () =>
    expect(findIndex(path.join(process.cwd(), 'test')))
      .resolves
      .toEqual([
        '.index',
        'items/.index'
      ]))

  // What glob 7 returned for the same trees.
  describe('in a temporary tree', () => {
    let root: string;
    beforeAll(() => {
      root = mkdtempSync(path.join(tmpdir(), 'export-indexer-'));
      for (const dir of ['b', 'a', 'Z', '_x', '10', '9', 'é', 'c/d', '.hidden']) {
        touch(path.join(root, 'tree', dir, '.index'));
      }
      touch(path.join(root, 'tree', '.index'));
      // Outside the tree, reached only through the links below.
      touch(path.join(root, 'outside', '.index'));
      touch(path.join(root, 'outside', 'sub', '.index'));
      linkDir(path.join(root, 'outside'), path.join(root, 'tree', 'c', 'inner'));
      linkDir(path.join(root, 'outside'), path.join(root, 'tree', '.dot-link'));
      linkDir(path.join(root, 'tree'), path.join(root, 'link'));

      touch(path.join(root, 'locked-tree', 'open', '.index'));
      touch(path.join(root, 'locked-tree', 'locked', '.index'));
      touch(path.join(root, 'locked-tree', 'locked', 'inner', '.index'));
      denyListing(path.join(root, 'locked-tree', 'locked'));
    });
    afterAll(() => {
      allowListing(path.join(root, 'locked-tree', 'locked'));
      rmSync(root, {recursive: true, force: true});
    });

    // A link to a directory gives the .index right under it, but is not searched further.
    const sorted = [
      '_x/.index',
      '.index',
      '10/.index',
      '9/.index',
      'a/.index',
      'b/.index',
      'c/d/.index',
      'c/inner/.index',
      'é/.index',
      'Z/.index'
    ];

    test('sorted, with / separators, skipping dot directories', () =>
      expect(findIndex(path.join(root, 'tree'))).resolves.toEqual(sorted))

    test('cwd that is a symbolic link', () =>
      expect(findIndex(path.join(root, 'link'))).resolves.toEqual(sorted))

    test('missing cwd', () =>
      expect(findIndex(path.join(root, 'missing'))).resolves.toEqual([]))

    test('cwd that is a file', () =>
      expect(findIndex(path.join(root, 'tree', '.index'))).rejects.toMatchObject({code: 'ENOTDIR'}))

    testWithDeniedListing('a directory that cannot be listed', () =>
      expect(findIndex(path.join(root, 'locked-tree')))
        .rejects.toMatchObject({code: expect.stringMatching(/^(EACCES|EPERM)$/)}))

    // Windows reports ENOENT here, which glob 7 passed over.
    test('cwd under a file', () => {
      const found = findIndex(path.join(root, 'tree', '.index', 'child'));
      return process.platform === 'win32'
        ? expect(found).resolves.toEqual([])
        : expect(found).rejects.toMatchObject({code: 'ENOTDIR'});
    });

    // Windows lets anyone pass through a directory they cannot list.
    testWithDeniedListing('cwd inside a directory that cannot be listed', () => {
      const found = findIndex(path.join(root, 'locked-tree', 'locked', 'inner'));
      return process.platform === 'win32'
        ? expect(found).resolves.toEqual(['.index'])
        : expect(found).rejects.toMatchObject({code: 'EACCES'});
    });

    // A directory removed while searching (with --watch, say) is passed over, not an error.
    test('a directory that is gone by the time it is read', async () => {
      const gone = path.join(root, 'tree', 'b');
      const goneAt = [path.resolve(gone), path.resolve(realpathSync(gone))];
      const realReaddir = nodeFs.readdir;
      // Called as (path, cb) by glob 7 and as (path, options, cb) by glob 14.
      const spy = jest.spyOn(nodeFs, 'readdir').mockImplementation(((...args: unknown[]) => {
        const dir = String(args[0]);
        const cb = args[args.length - 1] as (er: Error) => void;
        return goneAt.includes(path.resolve(dir))
          ? process.nextTick(cb, Object.assign(new Error(`ENOENT: no such file or directory, scandir '${dir}'`), {code: 'ENOENT'}))
          : (realReaddir as Function)(...args);
      }) as unknown as typeof nodeFs.readdir);
      try {
        await expect(findIndex(path.join(root, 'tree'))).resolves.toContain('a/.index');
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });
});
