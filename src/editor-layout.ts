// Editor layouts as the "vscode.getEditorLayout" and "vscode.setEditorLayout" commands describe them.
// Orientation 0 puts groups side by side and 1 stacks them; nested groups take the other orientation.
// The groups without nested groups are the editor groups, in the same order as their view columns.
export interface EditorLayout {
    orientation: 0 | 1;
    groups: EditorLayoutGroup[];
}

export interface EditorLayoutGroup {
    groups?: EditorLayoutGroup[];
    size?: number;
}

// Whether the editor group after `upper` (counted from 0) sits directly under it, just as wide.
// Undefined when the layout has no group `upper`, as for a group in another window.
export function isStackedBelow(layout: EditorLayout, upper: number): boolean | undefined {
    let index = 0;
    const visit = (groups: EditorLayoutGroup[], stacked: boolean): boolean | undefined => {
        for (const [position, group] of groups.entries()) {
            if (group.groups?.length) {
                const found = visit(group.groups, !stacked);
                if (found !== undefined) {
                    return found;
                }
            } else if (index++ === upper) {
                const next = groups[position + 1];
                return stacked && !!next && !next.groups?.length;
            }
        }
        return undefined;
    };
    return visit(layout.groups, layout.orientation === 1);
}

// The same groups with a new, empty column right of all of them
export function addColumnOnRight(layout: EditorLayout): EditorLayout {
    const columns = layout.orientation === 0 ? layout.groups : [{ groups: layout.groups }];
    return { orientation: 0, groups: [...columns, {}] };
}
