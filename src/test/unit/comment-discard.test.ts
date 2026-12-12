import * as assert from "assert";
import { confirmCommentDiscard } from "../../comment-discard";

suite("Comment discard", () => {
    test("closes without asking when there are no unsaved changes", async () => {
        let asked = false;
        const allowed = await confirmCommentDiscard(false, async () => {
            asked = true;
            return false;
        });
        assert.strictEqual(allowed, true);
        assert.strictEqual(asked, false);
    });

    test("keeps a changed comment when the prompt is dismissed", async () => {
        let asked = false;
        const allowed = await confirmCommentDiscard(true, async () => {
            asked = true;
            return false;
        });
        assert.strictEqual(allowed, false);
        assert.strictEqual(asked, true);
    });

    test("closes a changed comment when discard is confirmed", async () => {
        const allowed = await confirmCommentDiscard(true, async () => true);
        assert.strictEqual(allowed, true);
    });
});
