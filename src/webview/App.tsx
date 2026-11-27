import { ArrowUpRight, CheckCircle2, ChevronDown, ChevronRight, Circle, Ellipsis, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { parseStGitWebviewState, reconcileStGitSelection, reconcileStGitViewState } from "../stgit-webview";
import type { StGitNavigation, StGitViewRow, StGitViewState, StGitWebviewState } from "../stgit-webview";

type Selection = StGitViewState["selected"];
type ViewFile = StGitViewRow["files"][number];
type Choose = (selection: Selection, row?: HTMLTableRowElement) => void;
type ExtensionMessage =
    | { type: "ready" | "cancel" }
    | { type: "select"; patchId: string; path?: string; selectionVersion: number }
    | { type: "command"; command: string }
    | { type: "draft" | "submit"; body: string };

declare function acquireVsCodeApi(): {
    postMessage(message: ExtensionMessage): void;
    getState(): unknown;
    setState(state: StGitWebviewState): void;
};

const api = acquireVsCodeApi();
const savedState = parseStGitWebviewState(api.getState());
const command = (command: string) => api.postMessage({ type: "command", command });
const noFileCounts: StGitViewState["fileCounts"] = {};
// The counts reach their cells through a context, so that new counts redraw those cells and nothing else
const FileCounts = createContext(noFileCounts);

function matchesSelection(row: HTMLTableRowElement, selection: Selection): boolean {
    return row.dataset.patchId === selection.patchId && row.dataset.path === selection.path;
}

function nothingFocused(): boolean {
    return !document.activeElement || document.activeElement === document.body;
}

export function App() {
    const [state, setState] = useState<StGitViewState | null>(null);
    const [selected, setSelected] = useState<Selection>({ patchId: "I:" });
    const selectedRef = useRef(selected);
    const selectionVersion = useRef(0);
    const [draft, setDraft] = useState("");
    const focusOrigin = useRef<Element | null>(null);
    // What the previous incarnation of this webview saved; null once it has been restored
    const restoring = useRef<StGitWebviewState | null>(savedState);
    const messageRef = useRef<HTMLTextAreaElement>(null);

    const choose = useCallback<Choose>((selection, row) => {
        const previous = selectedRef.current;
        selectedRef.current = selection;
        if (row) {
            selectionVersion.current++;
        }
        setSelected((current) => (current.patchId === selection.patchId && current.path === selection.path ? current : selection));
        row?.focus();
        if (row || previous.patchId !== selection.patchId || previous.path !== selection.path) {
            api.postMessage({ type: "select", ...selection, selectionVersion: selectionVersion.current });
        }
    }, []);

    // Saves the live view state, but never before the previous state has been restored
    const persist = useCallback(() => {
        if (restoring.current) {
            return;
        }
        const composer = messageRef.current;
        api.setState({
            cursor: { selected: selectedRef.current, selectionVersion: selectionVersion.current },
            scrollY: window.scrollY,
            composer: composer ? { selectionStart: composer.selectionStart, selectionEnd: composer.selectionEnd, height: composer.style.height } : undefined,
        });
    }, []);

    useEffect(persist);

    useEffect(() => {
        // Scrolling, caret movement and resizing the message editor do not rerender
        const events = ["scroll", "keyup", "mouseup"];
        events.forEach((type) => window.addEventListener(type, persist, { passive: true }));
        return () => events.forEach((type) => window.removeEventListener(type, persist));
    }, [persist]);

    useEffect(() => {
        let currentState: StGitViewState | null = null;
        let pendingNavigation: StGitNavigation | undefined;
        const navigate = () => {
            const navigation = pendingNavigation;
            if (!navigation || !currentState) {
                return;
            }
            if (navigation.selectionVersion < selectionVersion.current) {
                pendingNavigation = undefined;
                return;
            }
            const target = navigation.target;
            const patch =
                "patchId" in target
                    ? currentState.rows.find(
                          (row) => row.id === target.patchId && (target.path === undefined || (row.expanded && row.files.some((file) => file.path === target.path))),
                      )
                    : currentState.rows.find((row) => row.expanded && row.files.some((file) => file.path === target.path));
            if (!patch) {
                return;
            }
            pendingNavigation = undefined;
            selectionVersion.current = navigation.selectionVersion;
            if (document.activeElement?.closest("tr[data-row]")) {
                focusOrigin.current = document.activeElement;
            }
            choose({ patchId: patch.id, path: target.path });
        };
        const onMessage = (event: MessageEvent<{ type: "render"; state: StGitViewState } | StGitNavigation>) => {
            if (event.data?.type === "navigate") {
                if (event.data.selectionVersion < selectionVersion.current) {
                    return;
                }
                pendingNavigation = event.data;
                navigate();
                return;
            }
            if (event.data?.type !== "render") {
                return;
            }
            const incoming = event.data.state;
            const previous = currentState;
            // A new webview adopts the host's cursor unless its predecessor saved a movement the host never received
            const savedCursor = restoring.current?.cursor;
            const initial = savedCursor && savedCursor.selectionVersion > incoming.selectionVersion ? savedCursor : incoming;
            const selection = reconcileStGitSelection(previous ? selectedRef.current : initial.selected, previous?.rows ?? [], incoming.rows);
            const focusedRow = document.activeElement?.closest<HTMLTableRowElement>("tr[data-row]");
            if (
                (focusedRow && !matchesSelection(focusedRow, selection) && matchesSelection(focusedRow, selectedRef.current)) ||
                (previous?.editing && !incoming.editing && document.activeElement?.closest(".composer")) ||
                (!previous && document.hasFocus() && nothingFocused())
            ) {
                focusOrigin.current = document.activeElement;
            }
            if (!previous?.editing && incoming.editing) {
                setDraft(incoming.editing.body);
            }
            if (!previous) {
                selectionVersion.current = initial.selectionVersion;
                selectedRef.current = incoming.selected;
            }
            choose(selection);
            currentState = reconcileStGitViewState(previous, incoming);
            setState(currentState);
            navigate();
        };
        window.addEventListener("message", onMessage);
        api.postMessage({ type: "ready" });
        return () => window.removeEventListener("message", onMessage);
    }, [choose]);

    useEffect(() => {
        // When VS Code focuses the webview, give keyboard focus to the selection
        // (or the message editor) unless something in the page already has it.
        const onFocus = () => {
            if (nothingFocused()) {
                (messageRef.current ?? document.querySelector<HTMLElement>("tr[data-row].selected"))?.focus({ preventScroll: true });
            }
        };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, []);

    useLayoutEffect(() => {
        if (state && restoring.current) {
            const { scrollY, composer } = restoring.current;
            if (scrollY !== undefined) {
                window.scrollTo(0, scrollY);
            }
            if (composer && messageRef.current) {
                messageRef.current.style.height = composer.height;
                messageRef.current.setSelectionRange(composer.selectionStart, composer.selectionEnd);
            }
            restoring.current = null;
        }
        if (focusOrigin.current) {
            const row = document.querySelector<HTMLElement>("tr[data-row].selected");
            if (row && document.activeElement !== row && (nothingFocused() || document.activeElement === focusOrigin.current)) {
                row.focus({ preventScroll: true });
            }
        }
        focusOrigin.current = null;
    }, [state, selected]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (state?.editing) {
                if (event.key === "Escape") {
                    event.preventDefault();
                    api.postMessage({ type: "cancel" });
                } else if (event.ctrlKey && event.key === "Enter") {
                    event.preventDefault();
                    api.postMessage({ type: "submit", body: draft });
                }
                return;
            }
            if (event.key === "Enter" && event.target instanceof HTMLTableRowElement && event.target.dataset.row) {
                event.preventDefault();
                api.postMessage({ type: "command", command: "stgit.toggleExpand" });
                return;
            }
            // With a modifier the page keys belong to VS Code, e.g. Ctrl+PageDown switches editor tabs
            const paging = (event.key === "PageDown" || event.key === "PageUp") && !event.ctrlKey && !event.altKey && !event.metaKey;
            if (!paging && !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                return;
            }
            event.preventDefault();
            const entries = [...document.querySelectorAll<HTMLTableRowElement>("tr[data-row]")];
            const current = entries.findIndex((row) => matchesSelection(row, selectedRef.current));
            const from = entries[current];
            // A page is one row less than fits in the window, so the row at its edge stays visible
            const page = from ? Math.max(1, Math.floor(window.innerHeight / from.getBoundingClientRect().height) - 1) : 1;
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : event.key === "PageDown" ? page : -page;
            const index = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1 : Math.max(0, Math.min(entries.length - 1, current + step));
            const next = entries[index];
            if (next?.dataset.patchId) {
                if (paging && from) {
                    // Scroll as far as the cursor moves, so it keeps its place in the window as in a text editor
                    window.scrollBy(0, next.getBoundingClientRect().top - from.getBoundingClientRect().top);
                }
                choose({ patchId: next.dataset.patchId, path: next.dataset.path }, next);
                next.scrollIntoView({ block: "nearest" });
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [state?.editing, draft, choose]);

    return (
        <>
            <ViewHeader
                branch={state?.branch ?? "StGit"}
                submodule={state?.submodule ?? ""}
                loading={state?.loading ?? false}
                notice={state?.notice ?? ""}
                noticeCommand={state?.noticeCommand ?? ""}
            />
            <FileCounts.Provider value={state?.fileCounts ?? noFileCounts}>
                <PatchTable rows={state?.rows} selected={selected} choose={choose} />
            </FileCounts.Provider>
            {state?.editing && <Composer kind={state.editing.kind} draft={draft} setDraft={setDraft} messageRef={messageRef} />}
        </>
    );
}

const ViewHeader = memo(function ViewHeader({
    branch,
    submodule,
    loading,
    notice,
    noticeCommand,
}: Pick<StGitViewState, "branch" | "submodule" | "loading" | "notice" | "noticeCommand">) {
    return (
        <>
            <header>
                {submodule && <div className="submodule">Submodule: {submodule}</div>}
                <div className="heading">
                    <div className="branch">{branch}</div>
                    <span className={loading ? "loading active" : "loading"} role="status" aria-live="polite" title={loading ? "Running / refreshing..." : undefined}>
                        <span className="spinner" aria-hidden="true" />
                        <span className="visually-hidden">{loading ? "Running / refreshing..." : ""}</span>
                    </span>
                    <button className="tool" title="Reload status (g)" aria-label="Reload status" onClick={() => command("stgit.reload")}>
                        <RotateCcw size={17} />
                    </button>
                    <button className="tool" title="Refresh patch (r)" aria-label="Refresh patch" onClick={() => command("stgit.refresh")}>
                        <RefreshCw size={17} />
                    </button>
                    <button className="tool" title="New patch (Shift+N)" aria-label="New patch" onClick={() => command("stgit.newPatch")}>
                        <Plus size={17} />
                    </button>
                    <button className="tool" title="StGit commands (h)" aria-label="StGit commands" onClick={() => command("stgit.help")}>
                        <Ellipsis size={17} />
                    </button>
                </div>
            </header>
            {notice && (
                <div className="notice">
                    <span>{notice}</span>
                    {noticeCommand && (
                        <button className="tool" title={notice} aria-label={notice} onClick={() => command(noticeCommand)}>
                            <ArrowUpRight size={17} />
                        </button>
                    )}
                </div>
            )}
        </>
    );
});

const Composer = memo(function Composer({
    kind,
    draft,
    setDraft,
    messageRef,
}: {
    kind: "create" | "edit";
    draft: string;
    setDraft: (draft: string) => void;
    messageRef: Ref<HTMLTextAreaElement>;
}) {
    return (
        <div className="composer">
            <label htmlFor="message">Commit message</label>
            <textarea
                id="message"
                ref={messageRef}
                autoFocus
                spellCheck
                placeholder="Subject (50 chars), blank line, then body (72 chars per line)"
                value={draft}
                onChange={(event) => {
                    setDraft(event.target.value);
                    api.postMessage({ type: "draft", body: event.target.value });
                }}
            />
            <div className="actions">
                <button onClick={() => api.postMessage({ type: "cancel" })}>Cancel</button>
                <button className="primary" onClick={() => api.postMessage({ type: "submit", body: draft })}>
                    {kind === "edit" ? "Update" : "Commit"}
                </button>
            </div>
        </div>
    );
});

const tableHeading = (
    <thead>
        <tr>
            <th scope="col" />
            <th scope="col">Status</th>
            <th scope="col">Patch / file</th>
            <th scope="col">Files</th>
        </tr>
    </thead>
);

const PatchTable = memo(function PatchTable({ rows, selected, choose }: { rows?: StGitViewRow[]; selected: Selection; choose: Choose }) {
    return (
        <table aria-label="StGit patches and files">
            {tableHeading}
            <tbody>
                {rows?.map((patch) => (
                    <PatchSection key={patch.id} patch={patch} selected={selected.patchId === patch.id ? selected : undefined} choose={choose} />
                ))}
            </tbody>
        </table>
    );
});

function samePatchHeader(previous: StGitViewRow, next: StGitViewRow): boolean {
    return (
        previous.id === next.id &&
        previous.kind === next.kind &&
        previous.symbol === next.symbol &&
        previous.description === next.description &&
        previous.expanded === next.expanded &&
        previous.marked === next.marked &&
        previous.empty === next.empty &&
        previous.highlighted === next.highlighted
    );
}

function FileCount({ patchId }: { patchId: string }) {
    return <td>{useContext(FileCounts)[patchId] || ""}</td>;
}

const PatchSection = memo(function PatchSection({ patch, selected, choose }: { patch: StGitViewRow; selected?: Selection; choose: Choose }) {
    return (
        <>
            <PatchRow patch={patch} isSelected={!!selected && selected.path === undefined} choose={choose} />
            {patch.expanded &&
                (patch.files.length ? (
                    patch.files.map((file) => <FileRow key={file.path} patchId={patch.id} file={file} isSelected={selected?.path === file.path} choose={choose} />)
                ) : (
                    <tr className="empty">
                        <td />
                        <td />
                        <td className="name" colSpan={2}>
                            {patch.kind === "I" || patch.kind === "W" ? "No changes" : "No files"}
                        </td>
                    </tr>
                ))}
        </>
    );
});

const PatchRow = memo(
    function PatchRow({ patch, isSelected, choose }: { patch: StGitViewRow; isSelected: boolean; choose: Choose }) {
        const section = patch.kind === "H" ? "history" : patch.kind === "+" ? "applied" : patch.kind === "-" ? "popped" : patch.kind === "I" ? "index" : "work-tree";
        return (
            <tr
                data-row="true"
                data-patch-id={patch.id}
                className={`entry ${section}${patch.highlighted ? " highlighted" : ""}${isSelected ? " selected" : ""}`}
                tabIndex={isSelected ? 0 : -1}
                aria-selected={isSelected}
                title={patch.description}
                onClick={(event) => choose({ patchId: patch.id }, event.currentTarget)}
                onDoubleClick={(event) => {
                    choose({ patchId: patch.id }, event.currentTarget);
                    api.postMessage({ type: "command", command: "stgit.toggleExpand" });
                }}
            >
                <td>
                    {patch.kind === "+" || patch.kind === "-" ? (
                        <button
                            className="expand mark"
                            title={patch.marked ? "Unmark patch (u)" : "Mark patch (m)"}
                            aria-label={patch.marked ? "Unmark patch" : "Mark patch"}
                            onClick={(event) => {
                                event.stopPropagation();
                                choose({ patchId: patch.id }, event.currentTarget.closest("tr")!);
                                api.postMessage({ type: "command", command: patch.marked ? "stgit.unmarkPatch" : "stgit.markPatch" });
                            }}
                            onDoubleClick={(event) => event.stopPropagation()}
                        >
                            {patch.marked ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                        </button>
                    ) : (
                        <span className="mark" />
                    )}
                    <button
                        className="expand"
                        title={patch.expanded ? "Collapse" : "Expand"}
                        aria-label={`${patch.expanded ? "Collapse" : "Expand"} ${patch.description}`}
                        aria-expanded={patch.expanded}
                        onClick={(event) => {
                            event.stopPropagation();
                            choose({ patchId: patch.id }, event.currentTarget.closest("tr")!);
                            api.postMessage({ type: "command", command: "stgit.toggleExpand" });
                        }}
                        onDoubleClick={(event) => event.stopPropagation()}
                    >
                        {patch.expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                </td>
                <td className="symbol">{patch.symbol}</td>
                <td className="name">
                    {patch.description}
                    {patch.empty ? " (empty)" : ""}
                </td>
                <FileCount patchId={patch.id} />
            </tr>
        );
    },
    (previous, next) => previous.choose === next.choose && previous.isSelected === next.isSelected && samePatchHeader(previous.patch, next.patch),
);

const FileRow = memo(function FileRow({ patchId, file, isSelected, choose }: { patchId: string; file: ViewFile; isSelected: boolean; choose: Choose }) {
    const row = { patchId, path: file.path };
    return (
        <tr
            data-row="true"
            data-patch-id={patchId}
            data-path={file.path}
            data-kind={file.kind}
            className={`entry file${file.highlighted ? " highlighted" : ""}${isSelected ? " selected" : ""}`}
            tabIndex={isSelected ? 0 : -1}
            aria-selected={isSelected}
            title={`${file.status}: ${file.name}${file.submodule ? " (submodule)" : ""}`}
            onClick={(event) => choose(row, event.currentTarget)}
            onDoubleClick={(event) => {
                choose(row, event.currentTarget);
                api.postMessage({ type: "command", command: "stgit.toggleExpand" });
            }}
        >
            <td />
            <td className="symbol">{file.kind}</td>
            <td className="name">
                {file.submodule && <span className="tag">submodule</span>}
                {file.name}
            </td>
            <td>{file.status}</td>
        </tr>
    );
});
