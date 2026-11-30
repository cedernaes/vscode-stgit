import * as assert from "assert";
import { EditorLayout, addColumnOnRight, isStackedBelow } from "../../editor-layout";

suite("Editor layout", () => {
    test("finds a group directly under another, just as wide", () => {
        const stacked: EditorLayout = { orientation: 1, groups: [{ size: 300 }, { size: 200 }] };
        assert.strictEqual(isStackedBelow(stacked, 0), true);
        assert.strictEqual(isStackedBelow(stacked, 1), false, "nothing under the last group");
        assert.strictEqual(isStackedBelow({ orientation: 0, groups: [{}] }, 0), false);
        assert.strictEqual(isStackedBelow({ orientation: 0, groups: [{}, {}] }, 0), false, "side by side");
    });

    test("counts groups in view column order through nested columns and rows", () => {
        // StGit pane over the message editor, diffs to the right
        const paneOnLeft: EditorLayout = { orientation: 0, groups: [{ groups: [{}, {}] }, {}] };
        assert.deepStrictEqual(
            [0, 1, 2].map((group) => isStackedBelow(paneOnLeft, group)),
            [true, false, false],
        );
        // Diffs to the left
        const paneOnRight: EditorLayout = { orientation: 0, groups: [{}, { groups: [{}, {}] }] };
        assert.deepStrictEqual(
            [0, 1, 2].map((group) => isStackedBelow(paneOnRight, group)),
            [false, true, false],
        );
        assert.strictEqual(isStackedBelow(paneOnRight, 3), undefined, "a group the layout does not have, as in another window");
    });

    test("does not count a group under a whole row, or a row under a group", () => {
        // [pane | other] over a group as wide as both
        assert.strictEqual(isStackedBelow({ orientation: 1, groups: [{ groups: [{}, {}] }, {}] }, 0), false);
        // The pane over [a | b]
        assert.strictEqual(isStackedBelow({ orientation: 1, groups: [{}, { groups: [{}, {}] }] }, 0), false);
    });

    test("adds a column right of stacked groups, keeping their sizes", () => {
        const stacked: EditorLayout = { orientation: 1, groups: [{ size: 300 }, { size: 200 }] };
        const widened = addColumnOnRight(stacked);
        assert.deepStrictEqual(widened, { orientation: 0, groups: [{ groups: [{ size: 300 }, { size: 200 }] }, {}] });
        assert.strictEqual(isStackedBelow(widened, 0), true, "the message editor stays under the pane");
        assert.strictEqual(isStackedBelow(widened, 2), false);
        const nested: EditorLayout = { orientation: 0, groups: [{ groups: [{}, {}] }] };
        assert.deepStrictEqual(addColumnOnRight(nested), { orientation: 0, groups: [{ groups: [{}, {}] }, {}] });
    });
});
