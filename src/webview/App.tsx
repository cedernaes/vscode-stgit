import { ArrowUpRight, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Ellipsis, Eye, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseStGitWebviewState, reconcileStGitSelection, reconcileStGitViewState } from "@/stgit-webview";
import type {
    StGitChangeTotals,
    StGitFileMotion,
    StGitIndexPosition,
    StGitNavigation,
    StGitViewOptions,
    StGitViewRow,
    StGitViewState,
    StGitWebviewCommand,
    StGitWebviewState,
} from "@/stgit-webview";
import { fileName, fileStatus, hasNoMessage, isSubmodule, rowDescription } from "./describe";
import { api } from "./vscode-api";

type Selection = StGitViewState["selected"];
type ViewFile = StGitViewRow["files"][number];
type Choose = (selection: Selection, row?: HTMLTableRowElement) => void;

type HostMessage = { type: "render"; state: StGitViewState } | StGitNavigation | { type: "fileMotionFinished"; selectionVersion: number };

const savedState = parseStGitWebviewState(api.getState());
const command = (command: StGitWebviewCommand) => api.postMessage({ type: "command", command });
const noFileCounts: StGitViewState["fileCounts"] = {};
const defaultView: StGitViewOptions = { unknownFiles: false, patchNames: false, ignoredFiles: false, indexPosition: "middle" };
// The counts reach their cells through a context, so that new counts redraw those cells and nothing else
const FileCounts = createContext(noFileCounts);

function matchesSelection(row: HTMLTableRowElement, selection: Selection): boolean {
    return row.dataset.patchId === selection.patchId && row.dataset.path === selection.path && (row.dataset.emptyList === "true") === !!selection.emptyList;
}

function sameSelection(a: Selection, b: Selection): boolean {
    return a.patchId === b.patchId && a.path === b.path && a.emptyList === b.emptyList;
}

function isFileLevelRow(row: HTMLTableRowElement): boolean {
    return row.dataset.path !== undefined || row.dataset.emptyList === "true";
}

function pageTarget(rows: HTMLTableRowElement[], current: number, step: number): HTMLTableRowElement {
    const from = rows[current];
    const { top, height } = from.getBoundingClientRect();
    const footerHeight = document.querySelector(".review-details")?.getBoundingClientRect().height ?? 0;
    const distance = Math.max(height, window.innerHeight - height - footerHeight);
    // Expanded files can put the next top-level row more than a screen away. Still advance to it.
    for (let index = current + step; rows[index]; index += step) {
        const farther = rows[index + step];
        if (!farther || Math.abs(farther.getBoundingClientRect().top - top) > distance) {
            return rows[index];
        }
    }
    return from;
}

function nothingFocused(): boolean {
    return !document.activeElement || document.activeElement === document.body;
}

export function App() {
    const [state, setState] = useState<StGitViewState | null>(null);
    const reviewing = !!state?.review;
    const [selected, setSelected] = useState<Selection>({ patchId: "I:" });
    const selectedRef = useRef(selected);
    const selectionVersion = useRef(0);
    const focusOrigin = useRef<{ element: Element | null; reveal?: boolean } | null>(null);
    const pendingFileMotion = useRef<number | undefined>(undefined);
    const reviewDetails = useRef<HTMLElement>(null);
    // Whether the last key was Ctrl+C, which starts chords of VS Code's keybindings
    const afterCtrlC = useRef(false);
    // The height that the Review mode details were dragged to; undefined fits them to their text
    const [reviewHeight, setReviewHeight] = useState(savedState.reviewHeight);
    // What the previous incarnation of this webview saved; null once it has been restored
    const restoring = useRef<StGitWebviewState | null>(savedState);

    const choose = useCallback<Choose>((selection, row) => {
        const previous = selectedRef.current;
        selectedRef.current = selection;
        if (row) {
            selectionVersion.current++;
        }
        setSelected((current) => (sameSelection(current, selection) ? current : selection));
        row?.focus();
        if (row || !sameSelection(previous, selection)) {
            api.postMessage({ type: "select", ...selection, selectionVersion: selectionVersion.current });
        }
    }, []);

    // Saves the live view state, but never before the previous state has been restored
    const persist = useCallback(() => {
        if (restoring.current) {
            return;
        }
        api.setState({
            cursor: { selected: selectedRef.current, selectionVersion: selectionVersion.current },
            scrollY: window.scrollY,
            ...(reviewHeight !== undefined && { reviewHeight }),
        });
    }, [reviewHeight]);

    useEffect(persist);

    useEffect(() => {
        // Scrolling does not rerender
        window.addEventListener("scroll", persist, { passive: true });
        return () => window.removeEventListener("scroll", persist);
    }, [persist]);

    useEffect(() => {
        let currentState: StGitViewState | null = null;
        let pendingNavigation: StGitNavigation | undefined;
        const navigate = () => {
            const navigation = pendingNavigation;
            if (!navigation || !currentState) {
                return false;
            }
            if (navigation.selectionVersion < selectionVersion.current) {
                pendingNavigation = undefined;
                return false;
            }
            const target = navigation.target;
            const patch =
                "patchId" in target
                    ? currentState.rows.find(
                          (row) =>
                              row.id === target.patchId &&
                              (target.emptyList
                                  ? row.expanded && row.files.length === 0
                                  : target.path === undefined || (row.expanded && row.files.some((file) => file.path === target.path))),
                      )
                    : currentState.rows.find((row) => row.expanded && row.files.some((file) => file.path === target.path));
            if (!patch) {
                return false;
            }
            pendingNavigation = undefined;
            selectionVersion.current = navigation.selectionVersion;
            if (document.activeElement?.closest("tr[data-row]")) {
                focusOrigin.current = { element: document.activeElement, reveal: navigation.reveal };
            }
            choose("patchId" in target ? target : { patchId: patch.id, path: target.path });
            return true;
        };
        const onMessage = (event: MessageEvent<HostMessage>) => {
            if (event.data?.type === "fileMotionFinished") {
                if (pendingFileMotion.current === event.data.selectionVersion) {
                    pendingFileMotion.current = undefined;
                }
                return;
            }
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
                focusOrigin.current = { element: document.activeElement };
            }
            if (!previous) {
                selectionVersion.current = initial.selectionVersion;
                selectedRef.current = incoming.selected;
            }
            currentState = reconcileStGitViewState(previous, incoming);
            setState(currentState);
            if (!navigate()) {
                choose(selection);
            }
        };
        window.addEventListener("message", onMessage);
        api.postMessage({ type: "ready" });
        return () => window.removeEventListener("message", onMessage);
    }, [choose]);

    useEffect(() => {
        // A background click can blur the row without taking focus out of the webview.
        const restoreRowFocus = () => {
            if (nothingFocused()) {
                document.querySelector<HTMLElement>("tr[data-row].selected")?.focus({ preventScroll: true });
            }
        };
        window.addEventListener("focus", restoreRowFocus);
        window.addEventListener("click", restoreRowFocus);
        return () => {
            window.removeEventListener("focus", restoreRowFocus);
            window.removeEventListener("click", restoreRowFocus);
        };
    }, []);

    useLayoutEffect(() => {
        if (state && restoring.current) {
            const { scrollY } = restoring.current;
            if (scrollY !== undefined) {
                window.scrollTo(0, scrollY);
            }
            restoring.current = null;
        }
        const origin = focusOrigin.current;
        if (origin) {
            const row = document.querySelector<HTMLElement>("tr[data-row].selected");
            if (row && document.activeElement !== row && (nothingFocused() || document.activeElement === origin.element)) {
                row.focus({ preventScroll: true });
                if (origin.reveal) {
                    row.scrollIntoView({ block: "nearest" });
                }
            }
        }
        focusOrigin.current = null;
    }, [state, selected]);

    // The details are as tall as their text, so the scroll padding that keeps the selected row clear of them follows their height.
    // Before the effect below, which reveals the selected row.
    useLayoutEffect(() => {
        const footer = reviewDetails.current;
        if (!footer) {
            return;
        }
        const root = document.documentElement.style;
        const measure = () => root.setProperty("--stgit-review-height", `${footer.getBoundingClientRect().height}px`);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(footer);
        return () => {
            observer.disconnect();
            root.removeProperty("--stgit-review-height");
        };
    }, [reviewing]);

    useLayoutEffect(() => {
        if (reviewing && document.activeElement?.matches("tr[data-row].selected")) {
            document.activeElement.scrollIntoView({ block: "nearest" });
        }
    }, [reviewing]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) {
                return;
            }
            // The key after Ctrl+C ends a chord, such as Ctrl+C Enter, and is VS Code's to handle
            const endsChord = afterCtrlC.current;
            afterCtrlC.current = event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "c";
            if (endsChord) {
                return;
            }
            if (state?.editing && event.key === "Escape") {
                event.preventDefault();
                api.postMessage({ type: "cancel" });
                return;
            }
            if (state?.editing && event.ctrlKey && event.key === "Enter") {
                event.preventDefault();
                api.postMessage({ type: "submit" });
                return;
            }
            if (event.key === "Enter" && event.target instanceof HTMLTableRowElement && event.target.dataset.row) {
                event.preventDefault();
                if (!event.target.dataset.emptyList) {
                    api.postMessage({ type: "command", command: "stgit.toggleExpand" });
                }
                return;
            }
            // `{` and `}` move to the start of the group of rows, as in Vim. Alt or Ctrl+Alt type them on some keyboards.
            if (
                (event.key === "{" || event.key === "}") &&
                !event.defaultPrevented &&
                !event.isComposing &&
                !event.metaKey &&
                (!event.ctrlKey || event.altKey) &&
                event.target instanceof HTMLTableRowElement &&
                event.target.dataset.row
            ) {
                event.preventDefault();
                const headings = [...document.querySelectorAll<HTMLTableRowElement>("tr[data-row]")].filter((row) => !isFileLevelRow(row));
                const current = headings.findIndex((row) => row.dataset.patchId === selectedRef.current.patchId);
                if (current < 0) {
                    return;
                }
                const groupStart = (index: number): number => (index > 0 && headings[index - 1].dataset.group === headings[index].dataset.group ? groupStart(index - 1) : index);
                const start = groupStart(current);
                // `{` goes from a file, or from below the start of the group, to the start of the group, else to that of the one above
                const target =
                    event.key === "}"
                        ? headings.findIndex((row, index) => index > current && row.dataset.group !== headings[current].dataset.group)
                        : start < current || isFileLevelRow(event.target)
                          ? start
                          : start > 0
                            ? groupStart(start - 1)
                            : -1;
                const next = headings[target];
                if (next) {
                    choose({ patchId: next.dataset.patchId! }, next);
                    next.scrollIntoView({ block: "nearest" });
                }
                return;
            }
            if (
                event.defaultPrevented ||
                event.isComposing ||
                event.ctrlKey ||
                event.altKey ||
                event.metaKey ||
                event.shiftKey ||
                !(event.target instanceof HTMLTableRowElement && event.target.dataset.row)
            ) {
                return;
            }
            const key = event.key === "j" ? "ArrowDown" : event.key === "k" ? "ArrowUp" : event.key;
            if (key === " ") {
                const { patchId, expanded } = event.target.dataset;
                if (patchId && !isFileLevelRow(event.target)) {
                    event.preventDefault();
                    if (!event.repeat) {
                        api.postMessage({ type: "setExpanded", patchId, expanded: expanded !== "true" });
                    }
                }
                return;
            }
            const horizontal = key === "ArrowLeft" || key === "ArrowRight";
            const paging = key === "PageDown" || key === "PageUp";
            if (!horizontal && !paging && !["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
                return;
            }
            const entries = [...document.querySelectorAll<HTMLTableRowElement>("tr[data-row]")];
            const selection = selectedRef.current;
            const from = entries.find((row) => matchesSelection(row, selection));
            if (!from) {
                return;
            }
            event.preventDefault();
            const move = (next: HTMLTableRowElement | undefined) => {
                if (!next?.dataset.patchId) {
                    return;
                }
                if (paging && next !== from) {
                    // Scroll as far as the cursor moves, so it keeps its place in the window as in a text editor
                    window.scrollBy(0, next.getBoundingClientRect().top - from.getBoundingClientRect().top);
                }
                const { patchId, path, emptyList } = next.dataset;
                choose(emptyList === "true" ? { patchId, emptyList: true } : { patchId, path }, next);
                next.scrollIntoView({ block: "nearest" });
            };
            const { patchId } = selection;
            const onFile = isFileLevelRow(from);
            const moveBetweenSections = (motion: StGitFileMotion) => {
                if (pendingFileMotion.current === selectionVersion.current) {
                    return;
                }
                pendingFileMotion.current = ++selectionVersion.current;
                api.postMessage({ type: "fileMotion", patchId, motion, selectionVersion: selectionVersion.current });
            };
            if (horizontal) {
                if (event.repeat) {
                    return;
                }
                if (key === "ArrowLeft" && onFile) {
                    moveBetweenSections("leave");
                } else if (key === "ArrowRight" && !onFile) {
                    if (from.dataset.expanded === "true") {
                        move(entries.find((row) => row.dataset.patchId === patchId && isFileLevelRow(row)));
                    } else {
                        moveBetweenSections("enter");
                    }
                }
                return;
            }
            const peers = entries.filter((row) => (onFile ? row.dataset.patchId === patchId && isFileLevelRow(row) : !isFileLevelRow(row)));
            const current = peers.indexOf(from);
            const step = key === "ArrowDown" || key === "PageDown" ? 1 : -1;
            if (onFile && (key === "ArrowUp" || key === "ArrowDown") && !peers[current + step]) {
                const section = from.parentElement;
                const adjacent = step === 1 ? section?.nextElementSibling : section?.previousElementSibling;
                if (adjacent?.tagName === "TBODY") {
                    moveBetweenSections(step === 1 ? "next" : "previous");
                }
                return;
            }
            const next = key === "Home" ? peers[0] : key === "End" ? peers[peers.length - 1] : paging ? pageTarget(peers, current, step) : (peers[current + step] ?? from);
            move(next);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [state?.editing, choose]);

    const review = state?.review?.patchId === selected.patchId ? state.review : undefined;
    return (
        <>
            <ViewHeader
                branch={state?.branch ?? "StGit"}
                submodule={state?.submodule ?? ""}
                loading={state?.loading ?? false}
                notice={state?.notice ?? ""}
                noticeCommand={state?.noticeCommand ?? ""}
                view={state?.view ?? defaultView}
            />
            <FileCounts.Provider value={state?.fileCounts ?? noFileCounts}>
                <PatchTable rows={state?.rows} selected={selected} choose={choose} patchNames={state?.view?.patchNames ?? false} />
            </FileCounts.Provider>
            {state?.editing && <Composer kind={state.editing.kind} />}
            {state?.review && (
                <section
                    className="review-details"
                    aria-labelledby="review-heading"
                    ref={reviewDetails}
                    style={reviewHeight === undefined ? undefined : { height: reviewHeight, maxHeight: `${maxReviewShare * 100}vh` }}
                >
                    <ReviewSash resize={setReviewHeight} />
                    <h2 id="review-heading">
                        Review mode <span>Ctrl+R to exit</span>
                    </h2>
                    <div className="review-content" key={selected.patchId} tabIndex={0}>
                        <ReviewTotals totals={review?.totals} unavailable={review?.totalsUnavailable} />
                        <pre>{review?.text ?? "Loading commit details..."}</pre>
                    </div>
                </section>
            )}
        </>
    );
}

const ViewHeader = memo(function ViewHeader({
    branch,
    submodule,
    loading,
    notice,
    noticeCommand,
    view,
}: Pick<StGitViewState, "branch" | "submodule" | "loading" | "notice" | "noticeCommand"> & { view: StGitViewOptions }) {
    return (
        <>
            <header>
                {submodule && <div className="submodule">Submodule: {submodule}</div>}
                <div className="heading">
                    <div className="branch" title={branch}>
                        {branch}
                    </div>
                    <button className="tool optional" title="Reload status (g)" aria-label="Reload status" onClick={() => command("stgit.reload")}>
                        <RotateCcw size={17} />
                    </button>
                    <button className="tool optional" title="Refresh patch (r)" aria-label="Refresh patch" onClick={() => command("stgit.refresh")}>
                        <RefreshCw size={17} />
                    </button>
                    <button className="tool optional" title="New patch (Shift+N)" aria-label="New patch" onClick={() => command("stgit.newPatch")}>
                        <Plus size={17} />
                    </button>
                    <ViewMenu view={view} />
                    <button className="tool" title="StGit commands (h)" aria-label="StGit commands" onClick={() => command("stgit.help")}>
                        <Ellipsis size={17} />
                    </button>
                </div>
                <span className={loading ? "loading active" : "loading"} role="status" aria-live="polite">
                    <span className="progress" aria-hidden="true" />
                    <span className="visually-hidden">{loading ? "Running / refreshing..." : ""}</span>
                </span>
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

// The options of what the window shows, each with the keys that toggle it
const viewOptions: { option: Exclude<keyof StGitViewOptions, "indexPosition">; label: string; keys: string; command: StGitWebviewCommand }[] = [
    { option: "unknownFiles", label: "Unknown files", keys: "t u", command: "stgit.toggleShowingUnknown" },
    { option: "patchNames", label: "Patch names", keys: "t n", command: "stgit.toggleShowingPatchNames" },
    { option: "ignoredFiles", label: "Ignored files", keys: "t i", command: "stgit.toggleShowingIgnored" },
];

// Where the Index and Work Tree can be
const indexPositions: { position: StGitIndexPosition; label: string }[] = [
    { position: "top", label: "Above the patches" },
    { position: "middle", label: "Between applied and unapplied" },
    { position: "bottom", label: "Below all patches" },
];

// A menu of the view options, which stays open while they are toggled, and closes when the focus leaves it
const ViewMenu = memo(function ViewMenu({ view }: { view: StGitViewOptions }) {
    const [menuOpen, setMenuOpen] = useState(false);
    const container = useRef<HTMLDivElement>(null);
    const items = () => [...(container.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
    useEffect(() => {
        if (menuOpen) {
            items()[0]?.focus();
        }
    }, [menuOpen]);
    const close = () => {
        setMenuOpen(false);
        container.current?.querySelector<HTMLElement>(".tool")?.focus();
    };
    return (
        <div
            className="view-menu"
            ref={container}
            onBlur={(event) => {
                if (!container.current?.contains(event.relatedTarget as Node | null)) {
                    setMenuOpen(false);
                }
            }}
        >
            <button className="tool" title="View options" aria-label="View options" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                <Eye size={17} />
            </button>
            {menuOpen && (
                <div
                    className="menu"
                    role="menu"
                    aria-label="View options"
                    onKeyDown={(event) => {
                        const all = items();
                        const current = all.indexOf(event.target as HTMLElement);
                        if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            close();
                        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            all[(current + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
                        }
                    }}
                >
                    {viewOptions.map(({ option, label, keys, command: toggle }) => (
                        <button key={option} role="menuitemcheckbox" aria-checked={view[option]} tabIndex={-1} onClick={() => command(toggle)}>
                            <span className="check">{view[option] && <Check size={14} />}</span>
                            <span className="label">{label}</span>
                            <kbd>{keys}</kbd>
                        </button>
                    ))}
                    <div className="group" role="presentation">
                        <span>Index and Work Tree</span>
                        <kbd>t w</kbd>
                    </div>
                    {indexPositions.map(({ position, label }) => (
                        <button
                            key={position}
                            role="menuitemradio"
                            aria-checked={view.indexPosition === position}
                            tabIndex={-1}
                            onClick={() => api.postMessage({ type: "setIndexPosition", position })}
                        >
                            <span className="check">{view.indexPosition === position && <Check size={14} />}</span>
                            <span className="label">{label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
});

// The message is written in a text editor under the pane; this bar shows that one is open and finishes it
const Composer = memo(function Composer({ kind }: { kind: "create" | "edit" | "squash" }) {
    const hint = { create: "Writing a commit message below", edit: "Editing the commit message below", squash: "Writing the squashed patch's message below" };
    const action = { create: "Commit", edit: "Update", squash: "Squash" };
    return (
        <div className="composer">
            <button className="hint" title="Show the commit message editor" onClick={() => api.postMessage({ type: "showMessage" })}>
                {hint[kind]}
            </button>
            <div className="actions">
                <button onClick={() => api.postMessage({ type: "cancel" })}>Cancel</button>
                <button className="primary" title="Ctrl+Enter" onClick={() => api.postMessage({ type: "submit" })}>
                    {action[kind]}
                </button>
            </div>
        </div>
    );
});

const tableHeading = (
    <thead>
        <tr>
            <th scope="col" />
            <th scope="col">
                <span className="visually-hidden">Status</span>
            </th>
            <th scope="col">Patch / file</th>
            <th scope="col">Files</th>
        </tr>
    </thead>
);

const PatchTable = memo(function PatchTable({ rows, selected, choose, patchNames }: { rows?: StGitViewRow[]; selected: Selection; choose: Choose; patchNames: boolean }) {
    return (
        <table aria-label="StGit patches and files">
            {tableHeading}
            {rows?.map((patch) => (
                <PatchSection key={patch.id} patch={patch} selected={selected.patchId === patch.id ? selected : undefined} choose={choose} patchNames={patchNames} />
            ))}
        </table>
    );
});

function samePatchHeader(previous: StGitViewRow, next: StGitViewRow): boolean {
    return (
        previous.id === next.id &&
        previous.kind === next.kind &&
        previous.status === next.status &&
        previous.title === next.title &&
        previous.longMessage === next.longMessage &&
        previous.untracked === next.untracked &&
        previous.ignored === next.ignored &&
        previous.name === next.name &&
        previous.expanded === next.expanded &&
        previous.marked === next.marked &&
        previous.empty === next.empty &&
        previous.highlighted === next.highlighted
    );
}

// The most of the window that the Review mode details can be dragged to take
const maxReviewShare = 0.9;

// The top edge of the Review mode details, dragged like the sashes between VS Code's editors. A double-click fits the
// details to their text again.
function ReviewSash({ resize }: { resize: (height: number | undefined) => void }) {
    const drag = useRef<{ startY: number; startHeight: number } | null>(null);
    const [dragging, setDragging] = useState(false);
    const stop = () => {
        drag.current = null;
        setDragging(false);
    };
    return (
        <div
            className={dragging ? "review-sash dragging" : "review-sash"}
            role="separator"
            aria-orientation="horizontal"
            // Keeps the keyboard focus on the selected row, and keeps the drag from selecting text
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={(event) => {
                if (event.button !== 0) {
                    return;
                }
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { startY: event.clientY, startHeight: event.currentTarget.parentElement!.getBoundingClientRect().height };
                setDragging(true);
            }}
            onPointerMove={(event) => {
                const start = drag.current;
                if (start) {
                    // No shorter than the heading, which says how to leave Review mode
                    const heading = event.currentTarget.nextElementSibling!.getBoundingClientRect().height;
                    const height = start.startHeight + start.startY - event.clientY;
                    resize(Math.round(Math.min(Math.max(height, heading), window.innerHeight * maxReviewShare)));
                }
            }}
            onPointerUp={stop}
            onLostPointerCapture={stop}
            onDoubleClick={() => resize(undefined)}
        />
    );
}

function ReviewTotals({ totals, unavailable }: { totals?: StGitChangeTotals; unavailable?: boolean }) {
    return (
        <p className="review-totals">
            {totals ? (
                <>
                    <span className="file-count">
                        {totals.files} {totals.files === 1 ? "file" : "files"} changed
                    </span>
                    <span className="line-counts" title={`${totals.addedLines} lines added, ${totals.deletedLines} lines deleted`}>
                        <span className="lines-added">+{totals.addedLines}</span> <span className="lines-deleted">-{totals.deletedLines}</span>
                    </span>
                </>
            ) : unavailable ? (
                "Change totals unavailable."
            ) : (
                "Loading change totals..."
            )}
        </p>
    );
}

function FileCount({ patchId }: { patchId: string }) {
    return <td>{useContext(FileCounts)[patchId] || ""}</td>;
}

const PatchSection = memo(function PatchSection({ patch, selected, choose, patchNames }: { patch: StGitViewRow; selected?: Selection; choose: Choose; patchNames: boolean }) {
    const isSelected = !!selected && selected.path === undefined && !selected.emptyList;
    return (
        <tbody className={isSelected && patch.expanded ? "patch-selected" : undefined}>
            <PatchRow patch={patch} isSelected={isSelected} choose={choose} patchNames={patchNames} />
            {patch.expanded &&
                (patch.files.length ? (
                    patch.files.map((file) => <FileRow key={file.path} patchId={patch.id} file={file} isSelected={selected?.path === file.path} choose={choose} />)
                ) : (
                    <tr
                        className={selected?.emptyList ? "empty selected" : "empty"}
                        data-row="true"
                        data-patch-id={patch.id}
                        data-empty-list="true"
                        tabIndex={selected?.emptyList ? 0 : -1}
                        aria-selected={!!selected?.emptyList}
                        onClick={(event) => choose({ patchId: patch.id, emptyList: true }, event.currentTarget)}
                    >
                        <td />
                        <td />
                        <td className="name" colSpan={2}>
                            {patch.kind === "I" || patch.kind === "W" ? "No changes" : "No files"}
                        </td>
                    </tr>
                ))}
        </tbody>
    );
});

const PatchRow = memo(
    function PatchRow({ patch, isSelected, choose, patchNames }: { patch: StGitViewRow; isSelected: boolean; choose: Choose; patchNames: boolean }) {
        const section = patch.kind === "H" ? "history" : patch.kind === "+" ? "applied" : patch.kind === "-" ? "popped" : patch.kind === "I" ? "index" : "work-tree";
        // The rows that `{` and `}` move between
        const group = patch.status === "!" ? "hidden" : section;
        const description = rowDescription(patch);
        const noMessage = hasNoMessage(patch);
        return (
            <tr
                data-row="true"
                data-patch-id={patch.id}
                data-group={group}
                data-expanded={patch.expanded}
                className={`entry ${section}${patch.highlighted ? " highlighted" : ""}${isSelected ? " selected" : ""}`}
                tabIndex={isSelected ? 0 : -1}
                aria-selected={isSelected}
                title={`${noMessage ? "No commit message" : description}${patch.empty ? " (empty patch)" : ""}`}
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
                        aria-label={`${patch.expanded ? "Collapse" : "Expand"} ${description || "patch without a commit message"}`}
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
                <td className="symbol">{patch.status}</td>
                <td className="name">
                    {patchNames && patch.name !== undefined && (
                        <span className="patch-name" title={patch.name}>
                            {patch.name}
                        </span>
                    )}
                    {patch.empty && <span className="tag empty">empty</span>}
                    {noMessage && <span className="tag no-message">no message</span>}
                    {description}
                </td>
                <FileCount patchId={patch.id} />
            </tr>
        );
    },
    (previous, next) =>
        previous.choose === next.choose && previous.isSelected === next.isSelected && previous.patchNames === next.patchNames && samePatchHeader(previous.patch, next.patch),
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
            title={`${fileStatus(file)}: ${fileName(file)}${isSubmodule(file) ? " (submodule)" : ""}`}
            onClick={(event) => choose(row, event.currentTarget)}
            onDoubleClick={(event) => {
                choose(row, event.currentTarget);
                api.postMessage({ type: "command", command: "stgit.toggleExpand" });
            }}
        >
            <td />
            <td className="symbol">{file.kind}</td>
            <td className="name">
                {isSubmodule(file) && <span className="tag">submodule</span>}
                {file.kind === "R" && <span className="tag similarity">{file.destination?.similarity ?? 0}%</span>}
                {fileName(file)}
            </td>
            <td />
        </tr>
    );
});
