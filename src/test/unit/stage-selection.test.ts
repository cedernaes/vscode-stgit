import * as assert from "assert";
import { correspondingLine } from "../../stage-selection";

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
});
