import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "fs";
import {tmpdir} from "os";
import path from "path";
import {findIndex} from "../findIndex";

describe('findIndex', () => {
  test('find', () =>
    expect(findIndex(path.join(process.cwd(), 'test')))
      .resolves
      .toEqual([
        '.index',
        'items/.index'
      ]))

  // What glob 7 returned for the same tree.
  describe('in a temporary tree', () => {
    let root: string;
    beforeAll(() => {
      root = mkdtempSync(path.join(tmpdir(), 'export-indexer-'));
      for (const dir of ['b', 'a', 'Z', '_x', '10', '9', 'é', 'c/d', '.hidden']) {
        mkdirSync(path.join(root, 'tree', dir), {recursive: true});
        writeFileSync(path.join(root, 'tree', dir, '.index'), '');
      }
      writeFileSync(path.join(root, 'tree', '.index'), '');
      // 'junction' lets Windows create it without admin rights; elsewhere it is ignored.
      symlinkSync(path.join(root, 'tree'), path.join(root, 'link'), 'junction');
    });
    afterAll(() => rmSync(root, {recursive: true, force: true}));

    const sorted = [
      '_x/.index',
      '.index',
      '10/.index',
      '9/.index',
      'a/.index',
      'b/.index',
      'c/d/.index',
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
  });
});
