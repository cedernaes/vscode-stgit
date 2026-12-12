export async function confirmCommentDiscard(hasUnsavedChanges: boolean, askToDiscard: () => Promise<boolean>): Promise<boolean> {
    if (!hasUnsavedChanges) {
        return true;
    }
    return await askToDiscard();
}
