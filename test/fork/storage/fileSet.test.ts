import * as fs from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {readDirectoryFileSet} from "../../../lib/storage/fileSet";

vi.mock("node:fs/promises", async (importOriginal) => {
    const original = await importOriginal<typeof fs>();
    return {...original, readFile: vi.fn(original.readFile), readdir: vi.fn(original.readdir)};
});

describe("directory snapshot consistency", () => {
    let root: string;
    let realFs: typeof fs;

    beforeEach(async () => {
        realFs = await vi.importActual<typeof fs>("node:fs/promises");
        root = await realFs.mkdtemp(path.join(tmpdir(), "z2m-fileset-"));
    });

    afterEach(async () => {
        vi.mocked(fs.readFile).mockImplementation(realFs.readFile);
        vi.mocked(fs.readdir).mockImplementation(realFs.readdir);
        await realFs.rm(root, {recursive: true, force: true});
    });

    it("retries when a new file appears during a read", async () => {
        const first = path.join(root, "first");
        await realFs.writeFile(first, "first");
        vi.mocked(fs.readFile).mockImplementationOnce(async (...args) => {
            const result = await realFs.readFile(...args);
            await realFs.writeFile(path.join(root, "new"), "new");
            return result;
        });
        const snapshot = await readDirectoryFileSet(root, 2);
        expect(snapshot.files.map((file) => [file.path, Buffer.from(file.data, "base64").toString()])).toEqual([
            ["first", "first"],
            ["new", "new"],
        ]);
    });

    it("does not treat a vanished child directory as an absent root", async () => {
        const child = path.join(root, "child");
        await realFs.mkdir(child);
        await realFs.writeFile(path.join(root, "keep"), "keep");
        vi.mocked(fs.readdir).mockImplementationOnce(async (...args) => {
            const result = await realFs.readdir(...args);
            await realFs.rm(child, {recursive: true});
            return result;
        });
        const snapshot = await readDirectoryFileSet(root, 2);
        expect(snapshot.files.map((file) => file.path)).toEqual(["keep"]);
    });

    it("still returns an empty set for a genuinely absent directory", async () => {
        expect((await readDirectoryFileSet(path.join(root, "missing"))).files).toEqual([]);
    });
});
