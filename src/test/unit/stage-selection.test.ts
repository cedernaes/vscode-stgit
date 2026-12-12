import * as assert from "assert";
import { correspondingLine, remainingIndexFileLine } from "../../stage-selection";

suite("Stage selection", () => {
    test("keeps the cursor on its file when a redraw changes line counts", () => {
        const before = "Branch\nIndex\n    Modified  file-a\nWork Tree";
        const after = "Branch\nIndex\n    Modified  file-b\n" + "    Modified  file-a\nWork Tree";
        assert.strictEqual(correspondingLine(before, after, 2), 3);
        assert.strictEqual(correspondingLine(after, before, 3), 2);
        assert.strictEqual(correspondingLine(before, before, 2), 2);
        assert.strictEqual(correspondingLine(before, "Branch\nIndex", 2), 1);
        const repeated = "Branch\nPatch A\n    file-a\n" + "Patch B\n    file-a\nEnd";
        const expanded = "Branch\nPatch A\n    file-a\n" + "Patch B\n    file-b\n    file-a\nEnd";
        assert.strictEqual(correspondingLine(repeated, expanded, 4), 5);
    });

    test("unstages files from the bottom while selecting the preceding indexed file", () => {
        const indexFiles = [".github/asd", ".github/asd2", ".github/asd3"];
        const workTreeFiles: string[] = [];
        while (indexFiles.length) {
            const before = [
                "> <no patch applied>",
                "   ▾ Index",
                ...indexFiles,
                "   ▾ Work Tree [+untracked]",
                ...(workTreeFiles.length ? workTreeFiles : ["     <no files>"]),
                "--",
            ].join("\n");
            const fileIndex = indexFiles.length - 1;
            const target = remainingIndexFileLine(1, fileIndex, indexFiles.length);
            const removed = indexFiles.pop()!;
            workTreeFiles.push(removed);
            const after = [
                "> <no patch applied>",
                "   ▾ Index",
                ...(indexFiles.length ? indexFiles : ["    <no files>"]),
                "   ▾ Work Tree [+untracked]",
                ...workTreeFiles,
                "--",
            ].join("\n");
            const selected = after.split("\n")[correspondingLine(before, after, target)];
            assert.strictEqual(selected, indexFiles.at(-1) ?? "   ▾ Index");
        }
    });

    test("unstaging the first indexed file selects the next one", () => {
        const before = "Index\n    alpha.txt\n    beta.txt\nWork Tree\nEnd";
        const after = "Index\n    beta.txt\nWork Tree\n    alpha.txt\nEnd";
        const target = remainingIndexFileLine(0, 0, 2);
        assert.strictEqual(after.split("\n")[correspondingLine(before, after, target)], "    beta.txt");
    });
});
