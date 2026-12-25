import { readablePageLabel } from "./page-label.js";
import {
  connectProject,
  rememberProject,
  resumeProject,
  setupSites,
} from "./connect-project.js";
import { resolveConfig, type PaletteConfig } from "./config.js";
export type { PaletteConfig, KomoConfig } from "./config.js";
import { adaptivePolling } from "./polling.js";
import { pinDirection } from "./pin-direction.js";
import { pinHostControls } from "./pin-clearance.js";
import { byAge, collisions, hitArea, pinStacks, stackWidth, type Box } from "./pin-stacks.js";
import type { PinUnit } from "./pin-groups.js";
import { drawHighlight, watchHighlight } from "./highlight.js";
import { createFramePortals, preserveFrameStyles } from "./frame-portals.js";
import { createFrameViewport } from "./frame-viewport.js";
import { SHELL_OFF_KEY, SHELL_PARAM, LEGACY_SHELL_PARAM, claimShell, shellNonce } from "./shell-session.js";
import { forget, migrateStorage } from "./storage-keys.js";
import {
  clientPoint,
  counterpart,
  framedByPalette,
  isElement,
  onFrame,
  pageDocument,
  pageElementsAt,
  pageFrame,
  screenRect,
} from "./frame-target.js";
import { guardPicks } from "./pick-guard.js";
import type { FrameViewport } from "./frame-iframe.js";
import { OptimisticQueue } from "./optimistic.js";
import { agentPrompt } from "./agent-prompt.js";
import { accentPicker } from "./lazy-accent-picker.js";
import { applyAccent, DEFAULT_ACCENT } from "./accent.js";
import { cardMotion } from "./card-motion.js";
import { drawerPresence } from "./drawer-presence.js";
import { reviewLayer } from "./review-layer.js";
import { floatingDrag, constrain, type Placement } from "./floating-drag.js";
import {
  EDGE_MARGIN,
  EDGE_SIDEBAR_MAX_HEIGHT,
  EDGE_SIDEBAR_MIN_HEIGHT,
  EDGE_SIDEBAR_MIN_WIDTH,
  EDGE_SIDEBAR_WIDTH,
  edgeSidebarOffsets,
  edgeSidebarPlacement,
  resizeEdgeBox,
  type EdgeResizeDir,
} from "./edge-sidebar.js";
import {
  boxFromAnchor,
  compressedDrawerSize,
  drawerCollapse,
  drawerExpandCompress,
  drawerExpandSpring,
  drawerRowEnter,
  drawerRowEnterDelay,
  drawerRowExit,
  drawerRowStagger,
} from "./drawer-expand-motion.js";
import { recordEmoji } from "./emoji-history.js";
import { reactionPicker } from "./reaction-picker.js";
import { appendRichComment } from "./message-links.js";
import { animate, loadMotion } from "./lazy-motion.js";
import { actionMenu, selectionMenu } from "./action-menu.js";
import {
  frameView,
  isCompactReview,
  mobileComposerPosition,
  pinBox,
  placeCard,
  type Edges,
  reviewLayout,
} from "./review-layout.js";
import type { FrameSizeControls } from "./frame-size.js";
import { createToolbar, type ToolbarMenuItem } from "./lazy-toolbar.js";
import { defaultToolbarItems, normalizeToolbarItems, toolbarLayout } from "./toolbar-items.js";
import { canonicalPage } from "./page.js";
import { allPages as everyPage, inPersistentRegion, threadOnPage } from "./thread-scope.js";
import { openState, type ReviewView } from "./open-state.js";
import { ApiError, CommentsApi } from "./api.js";
import { connectionIssue, type ConnectionIssue } from "./connection-issue.js";
import {
  captureAnchor,
  commentAnchorTarget,
  anchorPass,
  resolveAnchor,
  reviewOverlay,
  locateAnchor as measureAnchor,
} from "./anchors.js";
import {
  age,
  avatar,
  button,
  textEntry,
  el,
  googleLogo,
  icon,
  icons,
  initials,
  isolated,
  isolatedEvents,
  isolateEscape,
  onPage,
  reducedMotion,
  setAvatarResolver,
} from "./dom.js";
import { matchesShortcut, resolveDesignKeys, resolveShortcuts, type Shortcut } from "./shortcuts.js";
import { isMac, renderKbd } from "./kbd.js";
import { styles } from "./styles.js";
import { handleHeld, onHandleRelease } from "./design-hold.js";
import { followTheme } from "./theme.js";
import type {
  Anchor,
  Comment,
  CommentsController,
  CommentsOptions,
  PinSize,
  Thread,
} from "./types.js";
export type * from "./types.js";
import type { SnapshotContext } from "./thread-snapshot.js";

const pinSizes: readonly PinSize[] = ["full", "compact", "dot", "auto"];
const pinSizeNames: Record<PinSize, string> = { full: "Full", compact: "Compact", dot: "Dot", auto: "Auto" };

/** The mounted controller, published on its window for the framed app's host calls. */
const CONTROLLER_KEY = Symbol.for("palette.controller");
type ControllerSlot = Record<symbol, CommentsController | undefined>;
const outerController = () => {
  try {
    return (window.parent as unknown as ControllerSlot)[CONTROLLER_KEY];
  } catch {
    return undefined;
  }
};

const instances = new WeakMap<
  Document,
  { scope: string; controller: CommentsController }
>();

/** Initialize from inline public project settings. */
export function initPalette(config: PaletteConfig): CommentsController {
  return initComments(resolveConfig(config));
}

/** @deprecated Use `initPalette`. */
export const initKomo = initPalette;

/** Mount once on the client. The returned destroy() restores the host page. */
export function initComments(options: CommentsOptions): CommentsController {
  const noop: CommentsController = {
    destroy() {},
    open() {},
    restore() {},
    close() {},
    comment() {},
    async refresh() {},
  };
  if (typeof document === "undefined" || options.enabled === false) return noop;
  // Inside Frame's viewport iframe the toolbar belongs to Palette in the parent
  // window, so a host gesture there reaches that instance.
  if (framedByPalette())
    return {
      ...noop,
      open: () => outerController()?.open(),
      restore: () => outerController()?.restore(),
    };
  if (!options.endpoint) {
    console.error(
      "Palette: set `endpoint` to your Palette server (see the self-hosting guide).",
    );
    return noop;
  }
  migrateStorage();
  if (!options.repo || !options.branch || !options.project)
    throw new Error("Comments require repo, branch, and project.");
  if (
    options.pageRoot &&
    (options.pageRoot === document.body ||
      !document.body.contains(options.pageRoot))
  )
    throw new Error("pageRoot must be mounted inside body.");
  const endpoint = new URL(options.endpoint);
  if (
    endpoint.username ||
    endpoint.password ||
    (endpoint.protocol !== "https:" &&
      !(
        endpoint.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
      ))
  )
    throw new Error(
      "Use an HTTPS API endpoint without credentials; HTTP is allowed on localhost.",
    );
  setAvatarResolver(options.avatar);
  const shortcuts = resolveShortcuts(options.shortcuts);
  const designKeys = resolveDesignKeys(options.shortcuts);
  const hostPinSize = options.pins?.size ?? "full";
  if (!pinSizes.includes(hostPinSize))
    throw new Error(`Invalid Palette pins.size: "${hostPinSize}".`);
  const designEnabled = options.features?.designMode !== false;
  // The toolbar's latest commands, for shortcut help.
  let helpItems: ToolbarMenuItem[] = [];
  const toolbarItems = normalizeToolbarItems(options.toolbar?.items);
  const tagsEnabled = options.features?.tags !== false;
  const scope = JSON.stringify([
    endpoint.href,
    options.project,
    options.repo,
    options.branch,
  ]);
  const current = instances.get(document);
  if (current) {
    if (current.scope !== scope)
      throw new Error(
        "Destroy the current Palette instance before changing projects or branches.",
      );
    return current.controller;
  }
  options = { ...resumeProject(options) };
  const roots = [...document.body.childNodes].filter((node) =>
    node instanceof Element
      ? !node.matches("script,style,link,meta,template,noscript")
      : node.nodeType === 3 && node.textContent?.trim(),
  );
  const root =
    options.pageRoot ??
    (roots.length === 1 && roots[0] instanceof HTMLElement
      ? roots[0]
      : document.body);
  const surface =
    getComputedStyle(root).display === "contents" ? document.body : root;
  const canFrame = surface !== document.body;
  // Single-copy simulated viewport (frame.shell): this load is Palette's shell when it carries the nonce Palette
  // set in this tab, and the app runs only in the frame.
  const shellWanted = options.frame?.mode === "iframe" && options.frame.scale !== true && options.frame.shell === true;
  const shell = shellWanted ? shellNonce(options.project) : "";
  const sidebarModeKey = `palette:sidebar-mode:${options.project}:${options.repo}`;
  let sidebarMode: "background" | "edge" = (() => {
    if (!canFrame) return "edge";
    if (shell) return "background";
    try {
      const stored = localStorage.getItem(sidebarModeKey);
      if (stored === "edge" || stored === "background") return stored;
    } catch {
      /* Fall back to the configured mode when storage is blocked. */
    }
    return options.sidebar === "background" ? "background" : "edge";
  })();
  // A reviewer's pin size wins over the host default, like the sidebar mode.
  const pinSizeKey = `palette:pin-size:${options.project}:${options.repo}`;
  let pinSize = hostPinSize;
  try {
    const stored = localStorage.getItem(pinSizeKey) as PinSize | null;
    if (stored && pinSizes.includes(stored)) pinSize = stored;
  } catch {
    /* Use the host default when storage is blocked. */
  }
  // Dots are filled until this browser has opened the thread's latest comment.
  const readKey = `palette:read:${options.project}:${options.repo}`;
  let readAt: Record<string, number> = {};
  try {
    const stored = JSON.parse(localStorage.getItem(readKey) ?? "{}");
    if (stored && typeof stored === "object") readAt = stored;
  } catch {
    /* Every thread reads as unread when storage is blocked. */
  }
  const unread = (thread: Thread) => {
    const last = thread.comments.at(-1);
    return !!last && last.author.id !== api.user?.id && !(readAt[thread.id]! >= last.createdAt);
  };
  function markRead(thread: Thread) {
    const last = thread.comments.at(-1)?.createdAt ?? 0;
    if (readAt[thread.id]! >= last) return;
    delete readAt[thread.id];
    readAt[thread.id] = last;
    const ids = Object.keys(readAt);
    for (const id of ids.slice(0, Math.max(0, ids.length - 500))) delete readAt[id];
    try {
      localStorage.setItem(readKey, JSON.stringify(readAt));
    } catch {
      /* Read state lasts for this page when storage is blocked. */
    }
  }
  let compactSidebar = isCompactReview(innerWidth, innerHeight);
  let edgeSidebar = !compactSidebar && sidebarMode === "edge";
  // Set while Design mode has temporarily framed a floating sidebar, moved it
  // off its target, or the user has dragged it this session.
  let designFrame = false,
    designMoved = false,
    designDragged = false;
  // Development comments use a separate server-backed channel.
  const localSite = ["localhost", "127.0.0.1", "[::1]"].includes(
    location.hostname,
  );
  const sharedBranch = options.branch;
  const channelKey = `palette:channel:${options.project}:${options.repo}`;
  let channel: "local" | "shared" = "local";
  try {
    if (localStorage.getItem(channelKey) === "shared") channel = "shared";
  } catch {
    /* Default to the local channel when storage is blocked. */
  }
  if (localSite && channel === "local")
    options = { ...options, branch: "local" };
  let api = new CommentsApi(options);
  const abort = new AbortController();
  let destroyed = false,
    expanded = !!options.onboarding,
    mode = false,
    commentMode = false,
    hidden = options.showToolbar === false,
    toolbarDismissed = options.showToolbar === false,
    designActive = false,
    designReturnScrollTop = 0,
    account = !!options.onboarding,
    pending = false,
    refreshing = false,
    knownThreads = !!options.onboarding,
    sessionRevision = 0;
  let designReturnExpanded: boolean | null = null;
  let threads: Thread[] = [],
    selected: string | null = null,
    draft: Anchor | null = null;
  type ThreadRequest = { id: string; inspect: boolean; pending: boolean; rejected: boolean; opened?: boolean };
  let threadRequest: ThreadRequest | null = null;
  let rememberedView: ReviewView | null = null;
  let viewReady = false;
  let savedView = "";
  const cancelledLinks = new Set<string>();
  function cancelThreadRequest() {
    rememberedView = null;
    if (threadRequest && !threadRequest.opened) cancelledLinks.add(threadRequest.id);
    threadRequest = null;
  }
  // Made on this page, or shown on all pages with its anchor present here.
  const here = (thread: Thread, resolve: (anchor: Anchor) => unknown = resolveAnchor, current = page()) =>
    threadOnPage(thread, current, resolve);
  function onThreadPage(thread: Thread) {
    return here(thread) && !(threadRequest?.id === thread.id && (threadRequest.pending || threadRequest.rejected));
  }
  type DesignController = ReturnType<typeof import("./design-mode.js").createDesignMode>;
  let designController: DesignController | null = null;
  let designControllerPromise: Promise<DesignController | null> | null = null;
  let queuedDesignPick: { target: Element; precise: boolean } | null = null;
  const optimistic = new OptimisticQueue<Thread[]>(
    [],
    (next) => {
      if (destroyed) return;
      if (selected) {
        const id = optimistic.id(selected);
        if (id !== selected) {
          if (replies.has(selected)) {
            replies.set(id, replies.get(selected)!);
            replies.delete(selected);
          }
          if (dialogKey === selected) dialogKey = id;
          selected = id;
        }
      }
      if (editing) editing = optimistic.id(editing);
      threads = next;
      pinSnapshot = "";
      renderPins();
      renderList();
      renderToolbar();
      if (!account) renderDialog();
    },
    (next, id) =>
      next.map((thread) => ({
        ...thread,
        id: id(thread.id),
        comments: thread.comments.map((comment) => ({
          ...comment,
          id: id(comment.id),
        })),
      })),
  );
  function changeThread(id: string, change: (thread: Thread) => Thread | null) {
    return (items: Thread[], resolve: (id: string) => string) =>
      items.flatMap((thread) => {
        if (thread.id !== resolve(id)) return [thread];
        const next = change(thread);
        return next ? [next] : [];
      });
  }
  async function saveOptimistic(
    change: Parameters<typeof optimistic.submit>[0],
    save: Parameters<typeof optimistic.submit>[1],
    rollback?: () => void,
  ) {
    const client = api;
    const token = api.token;
    const session = sessionRevision;
    const obsolete = () =>
      destroyed ||
      api !== client ||
      session !== sessionRevision ||
      api.token !== token;
    try {
      await optimistic.submit(change, async (resolve) => {
        if (obsolete()) throw new DOMException("Session changed", "AbortError");
        return save(resolve);
      });
    } catch (reason) {
      if (obsolete()) throw new DOMException("Session changed", "AbortError");
      rollback?.();
      render();
      throw new Error(
        `Couldn't save. Your change was reverted. ${reason instanceof Error ? reason.message : "Try again."}`,
        { cause: reason },
      );
    }
    if (obsolete()) throw new DOMException("Session changed", "AbortError");
    if (!optimistic.busy) run(refresh);
  }
  let filter: "open" | "resolved" | "all" = "open",
    tagFilter = "",
    allPages = true,
    search = "",
    connection = "Connecting",
    error = "";
  let profileDraft: {
    name: string;
    avatarUrl: string;
    accentColor: string;
  } | null = null;
  let disposeAccentPicker: (() => void) | undefined;
  let profileSaveTimer = 0;
  let profileRevision = 0;
  let confirmedProfile: import("./types.js").Identity | null = null;
  let profileSaveQueue = Promise.resolve();
  let queuedProfile: {
    name: string;
    avatarUrl: string;
    accentColor: string;
    token: string;
    revision: number;
  } | null = null;
  function saveProfile() {
    clearTimeout(profileSaveTimer);
    const next = queuedProfile;
    queuedProfile = null;
    if (!next) return profileSaveQueue;
    profileSaveQueue = profileSaveQueue
      .catch(() => {})
      .then(async () => {
        if (api.token !== next.token) return;
        try {
          const result = await api.request<{
            user: import("./types.js").Identity;
          }>("me", "PATCH", {
            name: next.name,
            avatarUrl: next.avatarUrl,
            accentColor: next.accentColor,
          });
          if (api.token !== next.token) return;
          confirmedProfile = result.user;
          if (profileRevision === next.revision)
            api.save({ token: next.token, user: result.user });
          if (!destroyed) {
            renderToolbar();
            run(refresh);
          }
        } catch (error) {
          if (api.token === next.token && profileRevision === next.revision) {
            api.user = confirmedProfile;
            profileDraft = null;
            render();
          }
          throw new Error(
            `Couldn't save your profile. ${error instanceof Error ? error.message : "Try again."}`,
            { cause: error },
          );
        }
      });
    return profileSaveQueue;
  }
  function queueProfileSave(
    profile: { name: string; avatarUrl: string; accentColor: string },
    immediate = false,
  ) {
    if (!api.token || !profile.name.trim()) return;
    if (!confirmedProfile || confirmedProfile.id !== api.user?.id)
      confirmedProfile = api.user ? { ...api.user } : null;
    queuedProfile = {
      ...profile,
      name: profile.name.trim(),
      token: api.token,
      revision: ++profileRevision,
    };
    if (api.user)
      api.user = { ...api.user, ...profile, name: profile.name.trim() };
    renderToolbar();
    clearTimeout(profileSaveTimer);
    if (immediate) run(saveProfile);
    else profileSaveTimer = setTimeout(() => run(saveProfile), 500);
  }
  function googleSignIn() {
    const control = button(
      "Continue with Google",
      () => run(() => githubLogin("google")),
      "google-signin secondary",
    );
    control.prepend(googleLogo());
    return control;
  }
  let accessError = "";
  let issue: ConnectionIssue | null = null;
  let projectLoaded = false;
  let privateProject = false;
  let connectingProject = false;
  let setupSiteDraft =
    options.onboarding?.sites
      ?.filter(
        (site) => site.startsWith("https://") && site !== location.origin,
      )
      .join("\n") ?? "";
  let google = false;
  let movingThread: string | null = null;
  let pinMove: ReturnType<typeof import("./pin-move.js").startPinMove> | null = null;
  let pinMoveRevision = 0;
  let github = false,
    guests = false,
    guestResolve = false,
    apiTokens = false;
  // The server's snapshot support from /config; older servers have none.
  let snapshotLimits: import("./snapshot.js").SnapshotLimits | undefined;
  // The server accepts `share` on new threads (from /config) and the host opted in.
  let shareSupported = false;
  const sharing = () => !!options.share?.label && shareSupported && !!api.token;
  // The Account panel's API tokens view keeps its node (and a shown secret) until left.
  let tokenView: import("./account-tokens.js").TokenView | undefined;
  let tokenLoad: Promise<HTMLElement> | undefined;
  let tokenApi: CommentsApi | undefined;
  let parkedDraft: { anchor: Anchor; text: string } | null = null;
  const recoveredDrafts: { anchor: Anchor; text: string }[] = [];
  let dialogKey: string | null = null;
  let attachedKey: string | null = null;
  const cardPlacements = new Map<string, Placement>();
  const cardFollow = cardMotion(() => positionNotice());
  let draggedPin: { id: string; x: number; y: number } | null = null;
  let toolbarPlacement: Placement | undefined;
  const placementKey = `palette:drawer:${options.project}:${options.repo}`;
  let savedToolbarPlacement: Placement | undefined;
  try {
    const stored = JSON.parse(localStorage.getItem(placementKey) ?? "null");
    if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
      savedToolbarPlacement = {
        x: stored.x,
        y: stored.y,
        edgeX: ["left", "right"].includes(stored.edgeX)
          ? stored.edgeX
          : undefined,
        edgeY: ["top", "bottom"].includes(stored.edgeY)
          ? stored.edgeY
          : undefined,
      };
      toolbarPlacement = savedToolbarPlacement;
    }
  } catch {
    /* Storage may be unavailable on embedded previews. */
  }
  const sidebarPlacementKey = `palette:sidebar:${options.project}:${options.repo}`;
  let savedSidebarPlacement: Placement | undefined;
  let sidebarPlacement: Placement | undefined;
  let sidebarPeek = false;
  let sidebarWidth = EDGE_SIDEBAR_WIDTH;
  let sidebarHeight: number | null = null;
  try {
    const stored = JSON.parse(
      localStorage.getItem(sidebarPlacementKey) ?? "null",
    );
    if (Number.isFinite(stored?.width)) sidebarWidth = stored.width;
    if (Number.isFinite(stored?.height)) sidebarHeight = stored.height;
    if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
      savedSidebarPlacement = {
        x: stored.x,
        y: stored.y,
        edgeX: ["left", "right"].includes(stored.edgeX)
          ? stored.edgeX
          : undefined,
        edgeY: ["top", "bottom"].includes(stored.edgeY)
          ? stored.edgeY
          : undefined,
      };
      sidebarPlacement = savedSidebarPlacement;
    }
  } catch {
    /* Storage may be unavailable on embedded previews. */
  }
  const exitingDialogs = new Map<HTMLElement, (() => void) | undefined>();
  // Design mode proposals render as change cards; the module loads on first use.
  const designProposal = /^Proposed .+ \(preview only\)$/m;
  let designComments: Promise<typeof import("./design-comment.js")> | undefined;
  let summarizeDesign: ((body: string) => string) | undefined;
  // Once loaded, redraws render synchronously so dialogs don't change height.
  let designModule: typeof import("./design-comment.js") | undefined;
  const loadDesignComments = () =>
    (designComments ??= import("./design-comment.js").then((module) => {
      designModule = module;
      summarizeDesign = module.summarizeDesignComment;
      // Pin labels were drawn with the placeholder; refresh them with summaries.
      if (!destroyed) {
        pinSnapshot = "";
        renderPins(true);
      }
      return module;
    }));
  /**
   * Element a design change targets. The comment's anchor (scoped path, text,
   * context) wins when the recorded selector agrees or is ambiguous, as older
   * class-only selectors are; an exact selector wins if the pin has moved.
   */
  const designTarget = (anchor: Anchor) => (selector?: string) => {
    const anchored = resolveAnchor(anchor);
    let found: Element[] = [];
    try {
      if (selector) found = [...pageDocument().querySelectorAll(selector)];
    } catch {
      /* Not a valid selector; use the anchor. */
    }
    return found.length !== 1 || (anchored && found.includes(anchored)) ? (anchored ?? found[0] ?? null) : found[0];
  };
  /**
   * Opt-in snapshots of a new comment's target load in their own chunk, when the server
   * supports them and for signed-in reviewers (guests only if the server allows them).
   * `snapshot(anchor)` captures once per draft anchor and resolves to
   * `{ image?: data URL, html?, note? }`, so the composer can show it; posting
   * uploads it once the thread exists.
   */
  const draftImages = new WeakMap<Anchor, Promise<import("./snapshot.js").CapturedSnapshot | null>>();
  const draftOverlays = new WeakMap<Anchor, { target: Element; bounds: NonNullable<ReturnType<typeof locateAnchor>["component"]> }>();
  let snapshotModule: Promise<typeof import("./snapshot.js")> | undefined;
  const loadSnapshot = () => (snapshotModule ??= import("./snapshot.js"));
  const canAttachImage = () => !!snapshotLimits?.maxImageBytes && !!api.user &&
    (api.user.verified || snapshotLimits.guests);
  const snapshot = (anchor: Anchor, post?: (kind: string, body: Blob) => Promise<unknown>) => {
    const attachment = draftImages.get(anchor);
    const overlay = draftOverlays.get(anchor)?.target;
    const settings = options.snapshots;
    const area = anchor.width > 0 && anchor.height > 0;
    const image = settings?.image ?? area;
    if (snapshotLimits && canAttachImage() && (attachment || image || settings?.html))
      return loadSnapshot().then((module) => module.snapshotFor(
        anchor, overlay ? () => overlay : resolveAnchor, { ...settings, image }, snapshotLimits!, post,
        area ? anchor : undefined, attachment, !!overlay,
      ), () => null);
  };
  // Saved snapshots (thumbnails, the not-found fallback, the viewer, the draft preview)
  // render from their own chunk, loaded when a thread or draft first has one.
  let snapshotView: Promise<typeof import("./thread-snapshot.js")> | undefined;
  const loadSnapshotView = () => (snapshotView ??= import("./thread-snapshot.js"));
  // Drafts whose capture the reviewer removed before posting.
  const droppedSnapshots = new WeakSet<Anchor>();
  const draftSharing = new WeakMap<Anchor, boolean>();
  const loadingDraftImages = new WeakSet<Anchor>();
  /** A slot the snapshot chunk fills (see mountSnapshot). */
  const snapshotSlot = (mode: number, thread: Pick<Thread, "anchor" | "snapshot" | "page" | "id">, shot?: Promise<import("./snapshot.js").CapturedSnapshot | null>) => {
    const slot = el("div");
    void loadSnapshotView().then((module) => destroyed || module.mountSnapshot(slot, snapshotContext, mode, thread, shot), () => {});
    return slot;
  };
  /** Short text for pins and previews; design proposals read as a summary, not raw text. */
  const commentText = (body: string) =>
    designProposal.test(body)
      ? (summarizeDesign?.(body) ?? (void loadDesignComments(), "Design change"))
      : body;
  const firstLine = (body: string) => commentText(body).trim().split("\n")[0]!.slice(0, 100);
  let draftText = "",
    // A Design mode proposal attached to the new comment, shown as a change card.
    draftProposal = "",
    draftTags: string[] = [],
    guestName = "",
    editing: string | null = null,
    editText = "";
  let closePicker: ((immediate?: boolean) => void) | undefined;
  let submitAfterIdentity: (() => Promise<void>) | null = null;
  let focusBack = false;
  let lastPage = page(),
    toastTimer = 0,
    listScrollTimer = 0,
    frame = 0,
    githubTimer = 0;
  const replies = new Map<string, string>();
  const replySelections = new Map<string, [number, number, "forward" | "backward" | "none"]>();
  const host = el("div");
  // Names the project, so per-project preferences (recent colors) need no extra wiring.
  host.dataset.branchComments = options.project;
  host.dataset.sidebar = compactSidebar
    ? "mobile"
    : edgeSidebar
      ? "edge"
      : "background";
  Object.assign(host.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    margin: "0", padding: "0", border: "0", background: "transparent",
    zIndex: "2147483647",
    isolation: "isolate",
  });
  followTheme(host, options.theme, abort.signal);
  const shadow = host.attachShadow({ mode: "open" });
  const snapshotContext: SnapshotContext = {
    root: shadow,
    token: () => api.token,
    origin: () => new URL(options.endpoint).origin,
    dropped: droppedSnapshots,
    annotate(anchor, shot) {
      const limit = snapshotLimits?.maxImageBytes;
      if (draft !== anchor || !limit || !shot.image) return;
      void import("./snapshot-annotate.js").then(({ annotateImage }) =>
        annotateImage(shadow, shot.image!, limit, shot.markup, abort.signal, (image, markup) => {
          if (draft !== anchor || destroyed) return;
          draftImages.set(anchor, Promise.resolve({ ...shot, image, markup }));
          renderDialog();
        }),
      ).catch(() => notify("The image editor could not open."));
    },
    go: (url) => void go(url),
    notify,
    remove: (thread) =>
      run(() =>
        saveOptimistic(changeThread(thread.id, ({ snapshot: _, ...current }) => current), async (id) => {
          for (const kind in thread.snapshot) await api.request(`threads/${id(thread.id)}/snapshot/${kind}`, "DELETE");
        }),
      ),
  };
  const style = el("style");
  style.textContent = styles;
  const catcher = el("div", "catch");
  catcher.hidden = true;
  const pins = el("div", "pins"),
    dialogs = el("div"),
    toolbar = el("div", "toolbar"),
    sidebar = el("div"),
    hints = el("div");
  sidebar.tabIndex = -1;
  if (edgeSidebar) sidebar.classList.add("edge-sidebar");
  const edgeSensor = el("div", "edge-sidebar-sensor");
  edgeSensor.hidden = true;
  Object.assign(pins.style, { position: "fixed", inset: "0" });
  const pinPreview = el("div", "pin-preview");
  pinPreview.hidden = true;
  let previewTimer = 0;
  let previewSuppressed = false;
  let previewClosing = false;
  let previewThread: string | null = null;
  let previewMotion: Animation | null = null;
  let openingPreview = false;
  let hoverPreviewKey = "";
  const hidePreview = (immediate = false) => {
    clearTimeout(previewTimer);
    if (pinPreview.hidden || (previewClosing && !immediate)) return;
    // Undo a Before/After preview started from the hover card, keeping the open comment's.
    designModule?.resetDesignPreviews(
      new Set([...(threads.find((item) => item.id === selected && onThreadPage(item))?.comments.map((item) => item.id) ?? []), "draft"]),
    );
    previewClosing = true;
    previewMotion?.cancel();
    if (immediate || reducedMotion()) {
      pinPreview.hidden = true;
      previewThread = null;
      return;
    }
    const motion = pinPreview.animate(
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "translateY(3px) scale(.99)" },
      ],
      { duration: 150, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" },
    );
    previewMotion = motion;
    void motion.finished
      .then(() => {
        if (previewMotion === motion) {
          pinPreview.hidden = true;
          previewThread = null;
        }
      })
      .catch(() => {});
  };
  pinPreview.addEventListener("pointerenter", () => {
    if (previewSuppressed || movingThread || draggedPin) return;
    previewClosing = false;
    clearTimeout(previewTimer);
    previewMotion?.cancel();
  });
  pinPreview.addEventListener("pointerleave", () => hidePreview());
  const hoverOutline = el("div", "component-hover");
  hoverOutline.setAttribute("aria-hidden", "true");
  let hoverTarget: Element | null = null;
  let hoverPoint: { x: number; y: number } | null = null;
  let hoverFrame = 0;
  const live = el("div", "sr-only");
  live.setAttribute("aria-live", "polite");
  const toolbarRoot = createToolbar(toolbar, (id) => {
    if (id === "account") {
      if (!api.user) return icon("person");
      const portrait = avatar(api.user);
      portrait.classList.add("review-avatar");
      return portrait;
    }
    return icon(id as keyof typeof icons);
  });
  shadow.append(
    style,
    catcher,
    hoverOutline,
    pins,
    sidebar,
    edgeSensor,
    dialogs,
    pinPreview,
    hints,
    toolbar,
    live,
  );
  document.body.append(host);
  const syncReviewLayer = reviewLayer(host, abort.signal);
  // Modal libraries hide every body sibling from assistive tech; Palette stays
  // reachable. A capped rate yields to a library that keeps re-applying.
  let unhidden = 0,
    unhiddenAt = 0;
  const hostGuard = new MutationObserver((records) => {
    if (Date.now() - unhiddenAt > 1e3) [unhidden, unhiddenAt] = [0, Date.now()];
    if (++unhidden < 20)
      for (const record of records) host.removeAttribute(record.attributeName!);
  });
  hostGuard.observe(host, { attributeFilter: ["aria-hidden", "inert"] });
  const html = document.documentElement;
  function rememberStyles<K extends keyof CSSStyleDeclaration>(element: HTMLElement, keys: K[]): Pick<CSSStyleDeclaration, K> {
    return Object.fromEntries(keys.map((key) => [key, element.style[key]])) as Pick<CSSStyleDeclaration, K>;
  }
  const savedStyle = rememberStyles(surface, [
    "width", "boxSizing", "zoom", "transformOrigin", "transform", "position", "left", "top",
    "height", "minHeight", "paddingBottom", "overflow", "borderRadius", "background",
    "borderRight", "borderBottom", "clipPath",
  ]);
  const surfaceProperties = Object.keys(savedStyle).map((key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
  const restoreSurface = preserveFrameStyles(surface, surfaceProperties);
  const savedBody = rememberStyles(document.body, ["overflow", "background"]);
  const restoreBody = preserveFrameStyles(document.body, ["overflow", "background"]);
  const restoreHtml = preserveFrameStyles(html, ["overflow", "background"]);
  const fixedHeaders = new Map<HTMLElement, () => void>();
  const savedHtmlBackground = html.style.background;
  const portalFrame = createFramePortals(surface, host, options.frame?.include, geometry);
  // Reflow makes the frame the page's viewport, so viewport units follow it too.
  const frameViewport = createFrameViewport(host);
  // The visual frame in page CSS pixels, before any panning scroll.
  let frameBox = { left: 0, top: 0, width: 0, height: 0, logical: [0, 0], pan: false };
  // Size controls own a chosen logical viewport; until they load, use the window.
  const frameSizeKey = `palette:frame-size:${options.project}:${options.repo}`;
  let frameControls: FrameSizeControls | undefined;
  let frameControlsLoading = false;
  let frameArea: { left: number; top: number; width: number; height: number } | null = null;
  // The simulated viewport (frame.mode "iframe"): the page in its own same-origin iframe.
  const viewportEnabled = options.frame?.mode === "iframe" && options.frame.scale !== true;
  let viewport: FrameViewport | undefined;
  let viewportOpening = false;
  // The iframe shows a same-origin page and Palette reads the page through it.
  let viewportShown = false;
  // The last layout used the iframe, so this page was left untouched beneath it.
  let laidViewport = false;
  let viewportFailed = "";
  let storedInPlace = options.frame?.defaultMode === "transform";
  try {
    // Versioned like frame-size.ts's record; older entries mean the default.
    const stored = JSON.parse(localStorage.getItem(frameSizeKey) ?? "{}");
    storedInPlace = stored.v === 2 && typeof stored.inPlace === "boolean" ? stored.inPlace : options.frame?.defaultMode === "transform";
  } catch {
    /* Storage is blocked: viewport mode is the default. */
  }
  const wantsViewport = () =>
    viewportEnabled && !viewportFailed && (frameControls ? frameControls.separate : !storedInPlace);
  // The shell page leaves for the normal page once it can't show the viewport (after it opens).
  let shellReady = false;
  let shellMoving = false;
  let shellModule: Promise<typeof import("./shell-mode.js")> | undefined;
  const shellMode = () => (shellModule ??= import("./shell-mode.js"));
  function enterShell(ask = !restoring) {
    if (shellMoving) return;
    shellMoving = true;
    frameControls?.status({ active: false, loading: true });
    // The prompt protects unposted Design edits when the reviewer switches viewport mode.
    void shellMode().then(({ enterShell }) =>
      !destroyed && enterShell(options.project, ask, !!designController?.edited, (reason) => {
        if (destroyed) return;
        shellMoving = false;
        viewportFailed = reason;
        frameControls?.status({ active: false, reason });
        relayout();
      }),
    );
  }
  function leaveShell(reason = "") {
    if (shellMoving) return;
    shellMoving = true;
    let href = location.href;
    try {
      const shown = viewport?.iframe.contentWindow?.location.href;
      if (shown?.startsWith(location.origin)) href = shown;
    } catch {
      /* Leave for this page's URL. */
    }
    void shellMode().then(({ leaveShellPage }) => leaveShellPage(href, reason));
  }
  const syncShell = () => void shellMode().then(({ syncShell }) => syncShell(viewport?.iframe.contentWindow, shell));
  function closeViewport() {
    if (!viewport) return;
    viewport.destroy();
    viewport = undefined;
    viewportShown = false;
    // The page itself again: the bar's note, the stage pan and its scrollbars come back.
    frameControls?.status({ active: false });
    followSelection();
  }
  // Design mode's selection moves to the same element in the page now shown.
  function followSelection() {
    const previous = designController?.selected;
    if (!previous || previous.ownerDocument === pageDocument()) return;
    const next = counterpart(previous, pageDocument());
    designController!.clearSelection();
    if (next) designController!.select(next);
  }
  const relayout = () => {
    appliedViewport = "";
    scalePage();
    checkPage();
    geometry();
  };
  function openViewport() {
    if (viewport || viewportOpening) return;
    viewportOpening = true;
    frameControls?.status({ active: false, loading: true });
    // Where the reviewer was reading, before Frame moves this page.
    const scroll = framed && !laidViewport ? surface.scrollTop : scrollY / htmlZoom();
    void import("./frame-iframe.js").then(({ openFrameViewport }) => {
      viewportOpening = false;
      if (destroyed || !framed || viewport || !wantsViewport()) return;
      const opened: FrameViewport = (viewport = openFrameViewport({
        parent: shadow,
        before: catcher,
        url: framedUrl(),
        background: pageBackground,
        scroll,
        ready() {
          if (viewport !== opened) return;
          viewportShown = true;
          if (shell) syncShell();
          followSelection();
          frameControls?.status({ active: true });
          relayout();
        },
        failed(reason) {
          if (viewport !== opened) return;
          if (shell) return leaveShell(reason);
          viewportFailed = reason;
          closeViewport();
          frameControls?.status({ active: false, reason });
          relayout();
        },
        changed() {
          if (shell) syncShell();
          checkPage();
          geometry();
        },
      }));
      relayout();
    });
  }
  // The frame's document: the host's URL for it, without the shell's nonce.
  function framedUrl() {
    const url = new URL(options.frame?.iframeUrl?.(location) ?? location.href, location.href);
    if (shell) for (const name of [SHELL_PARAM, LEGACY_SHELL_PARAM]) url.searchParams.delete(name);
    return url.href;
  }
  /** The visible frame: the viewport iframe's port, else the page root. */
  const frameRect = () => (viewportShown && viewport ? viewport.port : surface).getBoundingClientRect();
  function designFrameBounds() {
    const rect = frameRect();
    if (!frameBox.pan || !frameArea) return rect;
    return {
      left: Math.max(rect.left, frameArea.left),
      top: Math.max(rect.top, frameArea.top),
      right: Math.min(rect.right, frameArea.left + frameArea.width),
      bottom: Math.min(rect.bottom, frameArea.top + frameArea.height),
    };
  }
  // A held handle never moves the frame, so one read serves the whole hold and its frames add no layout of their own.
  let heldFrame: ReturnType<typeof designFrameBounds> | undefined;
  const heldFrameRect = () => handleHeld() ? heldFrame ??= designFrameBounds() : (heldFrame = undefined, designFrameBounds());
  /** True for page elements shown inside the frame. */
  const inFramePage = (element: Element) =>
    viewportShown ? element.ownerDocument === pageDocument() : surface.contains(element);
  // pageRoot's counterpart in the viewport iframe.
  const framedRoot = (): Element => {
    const page = pageDocument();
    return page === document ? surface : (canFrame && counterpart(surface, page)) || page.body;
  };
  function loadFrameControls() {
    if (frameControlsLoading) return;
    frameControlsLoading = true;
    void import("./frame-size.js").then(({ mountFrameSize }) => {
      if (destroyed) return;
      frameControls = mountFrameSize(shadow, () => (viewportShown && viewport ? viewport.port : surface), frameSizeKey, (toggled, allowShell) => {
        // Turning Simulate real viewport on again retries one that couldn't load, and asks for a single copy again.
        if (toggled) {
          viewportFailed = "";
          try {
            forget(sessionStorage, SHELL_OFF_KEY);
          } catch {
            /* The retry remains in memory. */
          }
        }
        appliedViewport = "";
        scalePage(allowShell);
        geometry();
      }, frameView, viewportEnabled && (options.frame?.defaultMode === "transform" ? "transform" : "iframe"), {
        pan: schedulePan,
        designActive: () => designActive,
        onFrame,
        shortcuts,
        textEntry,
        shell: shellWanted,
        // Switching to 100% keeps the open comment's target in view.
        anchor() {
          const thread = threads.find((item) => item.id === selected);
          const anchor = draft ?? (thread && onThreadPage(thread) ? thread.anchor : null);
          const spot = anchor && locateAnchor(anchor);
          return spot && spot.attached ? { x: spot.x / htmlZoom(), y: spot.y / htmlZoom() } : null;
        },
      });
      frameControls.status(viewportShown ? { active: true } : viewportFailed ? { active: false, reason: viewportFailed } : { active: false, loading: !!viewport || viewportOpening });
      // The controls need a live view for panning at Design's default 100%.
      if (frameControls.sized || designActive) {
        appliedViewport = "";
        scalePage(true);
      } else frameControls.update(frameArea, htmlZoom());
    });
  }
  try {
    // Load a remembered size before Frame opens, so the page does not reflow twice.
    if (localStorage.getItem(frameSizeKey)) loadFrameControls();
  } catch {
    /* Storage is blocked: the default needs no controls until Frame opens. */
  }
  // A 100% frame larger than its stage pans by moving the page root; everything that
  // follows the frame moves in the same frame. Scroll events let Design mode, geometry
  // handles and the app's own floating UI re-measure: once on input, so their animation
  // frames run after this one, and once after the move, for those that measure at once.
  let panFrameId = 0;
  let panEvent = false;
  const panScroll = () => {
    panEvent = true;
    document.dispatchEvent(new Event("scroll", { bubbles: true }));
    panEvent = false;
  };
  function schedulePan() {
    if (panFrameId) return;
    panFrameId = requestAnimationFrame(panFrame);
    panScroll();
  }
  function panFrame() {
    panFrameId = 0;
    if (!framed || !frameArea || !frameControls || destroyed || laidViewport) return;
    const zoom = htmlZoom();
    const view = frameControls.view(
      { left: frameArea.left / zoom, top: frameArea.top / zoom, width: frameArea.width / zoom, height: frameArea.height / zoom },
      [innerWidth / zoom, innerHeight / zoom],
    );
    frameBox.left = view.left;
    frameBox.top = view.top;
    surface.style.left = `${view.left}px`;
    surface.style.top = `${view.top}px`;
    framePortals();
    frameControls.update(frameArea, zoom);
    renderPins(true);
    positionDialog();
    positionNotice();
    updateHover();
    panScroll();
  }
  function framePortals() {
    const zoom = htmlZoom();
    const left = frameBox.left;
    const top = frameBox.top;
    const { width, height } = frameBox;
    // The viewport iframe lays out its own portals and units; this page stays as it was.
    const active = framed && !destroyed && !laidViewport;
    const reflow = active && options.frame?.scale !== true;
    if (reflow) frameViewport.update(frameBox.logical);
    portalFrame.update(active ? {
      scale: appliedScale, left, top, zoom,
      bounds: { left, top, right: left + width, bottom: top + height, width, height },
    } : null);
    if (!reflow) frameViewport.update(null);
  }
  // The frame paints the page's own background; re-read it when a theme changes.
  // Frame's dark backdrop sits inline on body and html, so lift it while reading.
  function readPageBackground() {
    const backdrop = framed || pageTransitioning;
    const inline = [document.body.style.background, html.style.background];
    if (backdrop) {
      document.body.style.background = savedBody.background;
      html.style.background = savedHtmlBackground;
    }
    const color =
      [document.body, html]
        .map((node) => getComputedStyle(node).backgroundColor)
        .find((color) => color !== "rgba(0, 0, 0, 0)") ?? "#fff";
    if (backdrop) {
      [document.body.style.background, html.style.background] = inline;
      themeWatch.takeRecords();
    }
    return color;
  }
  let themeFrame = 0;
  const retone = () => {
    themeFrame ||= requestAnimationFrame(() => {
      themeFrame = 0;
      pageBackground = readPageBackground();
      markPageTone();
      if (framed || pageTransitioning) surface.style.background = pageBackground;
    });
  };
  const themeWatch = new MutationObserver(retone);
  // A page that follows the OS scheme repaints with no attribute change.
  const schemeQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined;
  schemeQuery?.addEventListener("change", retone);
  // Pin rings take the page's tone, so collapsed pins sit on light and dark sites.
  function markPageTone() {
    const [r, g, b] = /^rgb/.test(pageBackground) ? pageBackground.match(/[\d.]+/g)!.map(Number) : [255, 255, 255];
    pins.dataset.page = 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 128 ? "dark" : "light";
  }
  let framed = false;
  let pageTransitioning = false;
  let pageBackground = readPageBackground();
  markPageTone();
  for (const node of [html, document.body])
    themeWatch.observe(node, { attributes: true });
  let accountOpenTimer = 0;
  let pageMotion: Animation | undefined;
  function fadePage() {
    const opacity = Number(getComputedStyle(surface).opacity);
    // Reflow preserves native input coordinates and fixed descendants; fade without a transform.
    return surface.animate([{ opacity: opacity * 0.94 }, { opacity }], {
      duration: 250,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  }
  // True while reopening a remembered sidebar on load: skip the open motion.
  let restoring = false;
  const openStore = openState(
    `palette:open:${options.project}:${options.repo}`,
    options.restoreOpen,
  );
  const viewScope = () => JSON.stringify([options.branch, page()]);
  const toolbarDismissKey = `palette:toolbar-dismissed:${options.project}:${options.repo}`;
  try {
    if (sessionStorage.getItem(toolbarDismissKey) === "1") {
      toolbarDismissed = true;
      hidden = true;
    }
  } catch {
    /* Keep the dismissal in memory when session storage is blocked. */
  }
  // Hide comments keeps review running for this tab: pins, cards and the open
  // layout step aside while drafts, selection and list state wait in memory.
  const visibilityKey = `palette:comments-hidden:${options.project}:${options.repo}`;
  let commentsHidden = false,
    revealExpanded = false,
    revealScroll = 0;
  try {
    commentsHidden = !options.onboarding && sessionStorage.getItem(visibilityKey) === "1";
  } catch {
    /* Comments start shown when session storage is blocked. */
  }
  let searchOpen = false;
  let dockMotion: ReturnType<typeof animate> | undefined;
  let edgeMotions: ReturnType<typeof animate>[] = [];
  let edgeMorphGeneration = 0;
  let edgeMorphing = false;
  let drawerHome: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null = null;
  let dockCenter: number | undefined;
  let drawerContainerCenter: number | undefined;

  function placeToolbar(p: Placement) {
    // React mounts the drawer after its host; retain the saved coordinates until it has a size.
    if (!toolbar.offsetWidth || !toolbar.offsetHeight) return;
    toolbarPlacement = constrain(
      p,
      toolbar.offsetWidth,
      toolbar.offsetHeight,
      html.clientWidth,
      innerHeight,
    );
    toolbar.style.left = `${toolbarPlacement.x + toolbar.offsetWidth / 2}px`;
    if (toolbarPlacement.edgeY === "bottom" && !compactSidebar) {
      toolbar.style.top = "auto";
      toolbar.style.bottom = "calc(16px + env(safe-area-inset-bottom,0px))";
    } else {
      toolbar.style.top = `${toolbarPlacement.y}px`;
      toolbar.style.bottom = "auto";
    }
  }
  function placeSidebar(p: Placement) {
    if (sidebar.dataset.dragging === "true") {
      // Pointer moves already arrive constrained from floatingDrag. Avoid the
      // size reads and tip layout in positionSidebar on every touch event.
      sidebarPlacement = p;
      sidebar.style.left = `${p.x}px`;
      sidebar.style.top = `${p.y}px`;
      return;
    }
    if (!sidebar.offsetWidth) return;
    sidebarPlacement = constrain(
      p,
      sidebar.offsetWidth,
      sidebar.offsetHeight,
      html.clientWidth,
      innerHeight,
    );
    positionSidebar();
  }
  function applySidebarSize() {
    sidebar.style.width = `${sidebarWidth}px`;
    sidebar.style.height = sidebarHeight == null ? "" : `${sidebarHeight}px`;
    pointTips();
  }
  function persistSidebarPlacement() {
    savedSidebarPlacement = sidebarPlacement;
    try {
      localStorage.setItem(
        sidebarPlacementKey,
        JSON.stringify({
          ...savedSidebarPlacement,
          width: sidebarWidth,
          height: sidebarHeight,
        }),
      );
    } catch {
      /* Keep the placement in memory when storage is blocked. */
    }
  }
  function clampSidebarSize() {
    const vw = html.clientWidth;
    const vh = innerHeight;
    sidebarWidth = Math.min(
      Math.max(sidebarWidth, EDGE_SIDEBAR_MIN_WIDTH),
      Math.max(EDGE_SIDEBAR_MIN_WIDTH, vw - 2 * EDGE_MARGIN),
    );
    if (sidebarHeight != null)
      sidebarHeight = Math.min(
        Math.max(sidebarHeight, EDGE_SIDEBAR_MIN_HEIGHT),
        Math.max(
          EDGE_SIDEBAR_MIN_HEIGHT,
          Math.min(vh - 2 * EDGE_MARGIN, EDGE_SIDEBAR_MAX_HEIGHT),
        ),
      );
    applySidebarSize();
  }
  function positionSidebar() {
    if (compactSidebar || !edgeSidebar) return;
    // A size saved on a larger screen must not push the sidebar off this one.
    clampSidebarSize();
    const height =
      sidebar.offsetHeight ||
      Math.min(innerHeight - 2 * EDGE_MARGIN, EDGE_SIDEBAR_MAX_HEIGHT);
    const geometry = edgeSidebarPlacement(
      sidebarPlacement,
      sidebarWidth,
      height,
      html.clientWidth,
      innerHeight,
    );
    const offsets = edgeSidebarOffsets(
      geometry,
      html.clientWidth,
    );
    sidebar.style.left = `${geometry.x}px`;
    sidebar.style.top = `${geometry.y}px`;
    sidebar.style.setProperty(
      "--edge-account-max-height",
      `${Math.max(0, innerHeight - geometry.y - 28)}px`,
    );
    sidebar.style.right = "auto";
    sidebar.style.bottom = "auto";
    sidebar.style.transformOrigin =
      geometry.side === "left" ? "left center" : "right center";
    sidebar.style.setProperty("--edge-park-x", `${offsets.parked}px`);
    sidebar.style.setProperty("--edge-peek-x", `${offsets.peek}px`);
    edgeSensor.style.left = geometry.side === "left" ? "0px" : "";
    edgeSensor.style.right = geometry.side === "right" ? "0px" : "";
    if (expanded) {
      delete sidebar.dataset.collapsed;
      delete sidebar.dataset.peek;
      edgeSensor.hidden = true;
    } else {
      sidebar.dataset.collapsed = "true";
      if (sidebarPeek) sidebar.dataset.peek = "true";
      else delete sidebar.dataset.peek;
      edgeSensor.hidden = false;
    }
  }
  function syncEdgeMode() {
    host.dataset.sidebar = compactSidebar
      ? "mobile"
      : edgeSidebar
        ? "edge"
        : "background";
    sidebar.classList.toggle("edge-sidebar", edgeSidebar);
    sidebar.style.transition = "none";
    // Clear, don't zero: any translate makes the sidebar the containing block
    // for the fixed Frame panel and collapses it to zero height.
    sidebar.style.translate = "";
    sidebar.style.opacity = "";
    stopEdgeMotion(true);
    if (edgeSidebar) {
      if (!grip.isConnected) sidebar.prepend(grip);
    } else {
      grip.remove();
      delete sidebar.dataset.collapsed;
      delete sidebar.dataset.peek;
      edgeSensor.hidden = true;
    }
    void sidebar.offsetWidth;
    sidebar.style.transition = "";
  }
  let layoutMotions: Animation[] = [];
  let switchingSidebar = false;
  function stopLayoutMotion() {
    for (const motion of layoutMotions) motion.cancel();
    layoutMotions = [];
    pageTransitioning = false;
    pins.style.opacity = "";
  }
  function setSidebarMode(mode: "background" | "edge", temporary?: boolean) {
    if (
      compactSidebar ||
      mode === sidebarMode ||
      destroyed ||
      (!canFrame && mode === "background")
    )
      return;
    // Read the visible, possibly interrupted positions before settling layout.
    const nodes = () => [
      surface,
      sidebar.querySelector<HTMLElement>(".panel"),
      toolbar,
      dialogs.querySelector<HTMLElement>(".account-dialog"),
    ];
    const before = nodes().map((node) => node?.getBoundingClientRect());
    stopLayoutMotion();
    pageMotion?.cancel();
    pageMotion = undefined;
    dockMotion?.stop();
    dockMotion = undefined;
    stopEdgeMotion(true);
    clearEdgeRows();
    undockEdgeTabs();
    toolbar.style.translate = "";
    dockCenter = undefined;
    switchingSidebar = true;
    sidebarMode = mode;
    edgeSidebar = mode === "edge";
    if (!temporary) {
      designFrame = false;
      options = { ...options, sidebar: mode };
      try {
        localStorage.setItem(sidebarModeKey, mode);
      } catch {
        /* Keep the preference in memory when storage is blocked. */
      }
    }
    syncEdgeMode();
    scalePage();
    render();
    switchingSidebar = false;
    if (reducedMotion()) return;
    nodes().forEach((node, index) => {
      const from = before[index];
      if (!node?.isConnected || !from?.width) return;
      if (node === surface && options.frame?.scale !== true) {
        layoutMotions.push(fadePage());
        return;
      }
      if (node !== surface)
        node.getAnimations().forEach((motion) => motion.cancel());
      const to = node.getBoundingClientRect();
      if (!to.width) return;
      const zoom = to.width / node.offsetWidth;
      const end = getComputedStyle(node).transform;
      layoutMotions.push(
        node.animate(
          [
            {
              transform: `${end === "none" ? "" : end} translate(${(from.left - to.left) / zoom}px, ${(from.top - to.top) / zoom}px) scale(${from.width / to.width})`,
              transformOrigin: "top left",
            },
            { transform: end, transformOrigin: "top left" },
          ],
          { duration: 250, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    });
    const motions = layoutMotions;
    pageTransitioning = true;
    pins.style.opacity = "0";
    void Promise.all(motions.map((motion) => motion.finished))
      .then(() => {
        if (destroyed || motions !== layoutMotions) return;
        layoutMotions = [];
        pageTransitioning = false;
        pins.style.opacity = "";
        framePortals();
        portalFrame.reposition();
        geometry();
      })
      .catch(() => {});
  }
  function selectSetting<T extends string>(
    name: string,
    labelText: string,
    choices: Array<[T, string]>,
    value: T,
    onChange: (value: T) => void,
  ) {
    const field = el("div", "account-setting");
    const label = el("span", "account-setting-label", labelText);
    const select = selectionMenu(labelText, choices, value, (next) =>
      onChange(next as T),
    );
    select.querySelector("summary")!.dataset.focusKey = `setting-${name}`;
    field.append(label, select);
    return field;
  }
  function sidebarSetting() {
    if (compactSidebar)
      return selectSetting(
        "sidebar",
        "Sidebar",
        [["mobile", "Floating sidebar"]],
        "mobile",
        () => {},
      );
    if (!canFrame)
      return el("p", "muted", "Floating sidebar · Set pageRoot for Frame.");
    return selectSetting(
      "sidebar",
      "Sidebar",
      [
        ["edge", "Floating"],
        ["background", "Frame"],
      ],
      sidebarMode,
      setSidebarMode,
    );
  }
  /** A labelled checkbox, used by the account default and the comment box. */
  function shareToggle(label: string, checked: boolean, className: string, onChange: (share: boolean) => void) {
    const field = el("label", className);
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.focusKey = className;
    input.addEventListener("change", () => onChange(input.checked));
    field.append(input, el("span", "", label));
    return field;
  }
  function shareSetting() {
    const setting = el("div", "account-setting");
    setting.append(
      el("span", "account-setting-label", "New comments"),
      shareToggle(options.share!.label, api.shareComments, "account-share", (share) => {
        const client = api;
        const previous = client.shareComments;
        client.shareComments = share;
        client.request("me/settings", "PATCH", { shareComments: share }).catch((reason: unknown) => {
          if (api !== client || client.shareComments !== share) return;
          client.shareComments = previous;
          notify(`Couldn't save the sharing setting. ${reason instanceof Error ? reason.message : "Try again."}`);
          render();
        });
      }),
      el("p", "muted", "The default for each new comment. You can change it in the comment box."),
    );
    return setting;
  }
  function channelSetting() {
    const setting = selectSetting(
      "channel",
      "Comments",
      [
        ["local", "Local development"],
        ["shared", "Site comments"],
      ],
      channel,
      setChannel,
    );
    setting.append(
      el("p", "muted", "Separate channels, both saved to this project."),
    );
    return setting;
  }
  function setChannel(value: "local" | "shared") {
    if (value === channel || destroyed) return;
    if (pending || optimistic.busy) {
      notify("Wait for your changes to save.");
      return;
    }
    channel = value;
    try {
      localStorage.setItem(channelKey, value);
    } catch {
      /* Keep the choice in memory when storage is blocked. */
    }
    options = {
      ...options,
      branch: value === "local" ? "local" : sharedBranch,
    };
    api.cancelReads();
    api = new CommentsApi(options);
    refreshing = projectLoaded = false;
    lastRefresh = undefined;
    accessError = "";
    issue = null;
    connection = "Connecting";
    google = github = guests = guestResolve = privateProject = apiTokens = false;
    selected = null;
    draft = null;
    parkedDraft = null;
    hydrateThreads();
    render();
    retryConnection();
  }
  function hydrateThreads() {
    cancelThreadRequest();
    sessionRevision++;
    refreshing = false;
    accessError = "";
    selected = null;
    lastRefresh = undefined;
    const cached = api.cached();
    knownThreads = cached !== null;
    optimistic.reset(visibleThreads(cached ?? []));
  }
  const grip = el("div", "edge-sidebar-grip");
  grip.setAttribute("aria-hidden", "true");
  // The grip and Design mode's inspector heading both move the floating sidebar.
  const dragSidebar = (handle: HTMLElement) =>
    floatingDrag(
      sidebar,
      handle,
      placeSidebar,
      abort.signal,
      () => {
        // A manual move wins: Design mode stops avoiding until it reopens.
        designMoved = false;
        designDragged = true;
        presence.show();
      },
      () => {
        persistSidebarPlacement();
        presence.update();
      },
      () => expanded && edgeSidebar && !edgeMorphing,
    );
  dragSidebar(grip);
  sidebar.prepend(grip);
  const resizeDirs: EdgeResizeDir[] = [
    "n",
    "s",
    "e",
    "w",
    "ne",
    "nw",
    "se",
    "sw",
  ];
  for (const dir of resizeDirs) {
    const handle = el("div", `edge-sidebar-resize edge-sidebar-resize-${dir}`);
    handle.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || !expanded || !edgeSidebar || edgeMorphing)
          return;
        event.preventDefault();
        event.stopPropagation();
        for (const animation of sidebar.getAnimations()) animation.cancel();
        sidebar.style.transition = "none";
        const start = sidebar.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const move = (e: PointerEvent) => {
          if (e.pointerId !== event.pointerId) return;
          const next = resizeEdgeBox(
            dir,
            start,
            e.clientX - startX,
            e.clientY - startY,
            html.clientWidth,
            innerHeight,
          );
          sidebarWidth = next.width;
          if (dir.includes("n") || dir.includes("s"))
            sidebarHeight = next.height;
          sidebarPlacement = { x: next.left, y: next.top };
          sidebar.style.left = `${next.left}px`;
          sidebar.style.top = `${next.top}px`;
          applySidebarSize();
        };
        const end = (e: PointerEvent) => {
          if (e.pointerId !== event.pointerId) return;
          removeEventListener("pointermove", move, true);
          removeEventListener("pointerup", end, true);
          removeEventListener("pointercancel", end, true);
          sidebar.style.transition = "";
          persistSidebarPlacement();
          positionSidebar();
        };
        addEventListener("pointermove", move, {
          capture: true,
          passive: false,
        });
        addEventListener("pointerup", end, true);
        addEventListener("pointercancel", end, true);
      },
      { signal: abort.signal },
    );
    sidebar.append(handle);
  }
  for (const hint of ["left", "right", "top", "bottom"])
    sidebar.append(el("div", `edge-sidebar-snap edge-sidebar-snap-${hint}`));
  const peek = (value: boolean) => {
    sidebarPeek = value;
    if (!expanded && edgeSidebar && !edgeMorphing) positionSidebar();
  };
  edgeSensor.addEventListener("pointerenter", () => peek(true));
  edgeSensor.addEventListener("pointerleave", () => peek(false));
  edgeSensor.addEventListener("pointerup", (event) => {
    if (event.button === 0 && !expanded) toggleExpanded(true);
  });
  sidebar.addEventListener("pointerenter", () => peek(true));
  sidebar.addEventListener("pointerleave", () => peek(false));
  addEventListener(
    "resize",
    () => {
      if (destroyed || !edgeSidebar || edgeMorphing) return;
      clampSidebarSize();
      positionSidebar();
    },
    { signal: abort.signal, passive: true },
  );
  syncEdgeMode();
  const presence = drawerPresence(
    toolbar,
    () => designActive || expanded || mode || account || !!draft || !!selected,
    abort.signal,
    options.autoHideDrawer,
  );
  floatingDrag(
    toolbar,
    toolbar,
    placeToolbar,
    abort.signal,
    () => {
      presence.show();
      dockMotion?.stop();
      toolbar.style.translate = "0px 0px";
    },
    () => {
      savedToolbarPlacement = toolbarPlacement;
      try {
        localStorage.setItem(
          placementKey,
          JSON.stringify(savedToolbarPlacement),
        );
      } catch {
        /* Keep the placement in memory when storage is blocked. */
      }
      renderToolbar();
      presence.update();
    },
    () => !expanded,
    (target) => !!target.closest(".morphing-menu__shortcut"),
  );

  const toolbarSize = new ResizeObserver(() => {
    if (toolbar.dataset.edgeTabs === "true") return;
    if (toolbarPlacement) placeToolbar(toolbarPlacement);
    else if (options.drawerContainer) renderToolbar();
  });
  toolbarSize.observe(toolbar);
  if (options.drawerContainer) toolbarSize.observe(options.drawerContainer);

  const htmlZoom = () =>
    (html as HTMLElement & { currentCSSZoom?: number })
      .currentCSSZoom ?? 1;
  function page() {
    const current = (pageFrame()?.contentWindow?.location as Location | undefined) ?? location;
    return canonicalPage(options.page?.(current) ?? current.pathname);
  }
  type NoticePosition = {
    cardKey: string | null;
    left: number;
    top: number;
    anchor?: Anchor;
    offsetX: number;
    offsetY: number;
    scrollX: number;
    scrollY: number;
  };
  const noticePositions = new WeakMap<HTMLElement, NoticePosition>();
  let activeNotice: HTMLElement | null = null;
  let noticeFrame = 0;
  const noticeMoves = new WeakMap<
    HTMLElement,
    { animation: Animation; left: number; top: number }
  >();
  function followNotices() {
    cancelAnimationFrame(noticeFrame);
    if (destroyed || !shadow.querySelector(".floating-notice")) return;
    positionNotice();
    noticeFrame = requestAnimationFrame(followNotices);
  }
  function captureNoticePosition(
    anchor = draft ?? threads.find((t) => t.id === selected)?.anchor,
  ): NoticePosition | undefined {
    const rect = dialogs.firstElementChild?.getBoundingClientRect();
    if (!rect || account) return;
    const target = anchor ? locateAnchor(anchor) : null;
    return {
      cardKey: dialogKey,
      left: rect.left,
      top: rect.top,
      anchor,
      offsetX: rect.left - (target?.x ?? 0),
      offsetY: rect.top - (target?.y ?? 0),
      scrollX: scrollX,
      scrollY: scrollY,
    };
  }
  function dismissNotice(toast: HTMLElement) {
    if (toast.dataset.closing) return;
    toast.dataset.closing = "true";
    toast.inert = true;
    toast.setAttribute("aria-hidden", "true");
    if (activeNotice === toast) {
      activeNotice = null;
      clearTimeout(toastTimer);
    }
    if (reducedMotion()) {
      toast.remove();
      return;
    }
    const exit = toast.animate(
      [
        {
          opacity: getComputedStyle(toast).opacity,
          translate: "0px 0px",
          scale: 1,
        },
        {
          opacity: 0,
          translate:
            toast.dataset.attached === "true"
              ? `0px ${(toast.dataset.placement === "above" ? 1 : -1) * (toast.offsetHeight / 2 + 10)}px`
              : "0px 3px",
          scale: toast.dataset.attached === "true" ? 0.94 : 0.99,
        },
      ],
      { duration: 150, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" },
    );
    void exit.finished.catch(() => {}).finally(() => toast.remove());
  }
  function notify(
    text: string,
    action?: { label: string; run: () => void | Promise<unknown> },
    position = captureNoticePosition(),
  ) {
    live.textContent = text;
    if (activeNotice) dismissNotice(activeNotice);
    const toast = el("div", "toast floating-notice");
    activeNotice = toast;
    if (position) noticePositions.set(toast, position);
    toast.setAttribute("role", action ? "alertdialog" : "status");
    toast.setAttribute("aria-label", text);
    toast.append(icon("info"), el("span", "", text));
    if (action)
      toast.append(
        button(
          action.label,
          ({ currentTarget }) => {
            const pending = action.run();
            if (!pending) return dismissNotice(toast);
            // A retry keeps its notice, marked busy, until it settles; a failure replaces it.
            const node = currentTarget as HTMLButtonElement;
            clearTimeout(toastTimer);
            node.disabled = true;
            node.setAttribute("aria-busy", "true");
            node.textContent = "Trying…";
            void pending.finally(() => activeNotice === toast && dismissNotice(toast));
          },
          "notice-action",
        ),
      );
    toast.append(
      button("Dismiss notice", () => dismissNotice(toast), "icon", "close"),
    );
    shadow.append(toast);
    positionNotice();
    followNotices();
    if (!reducedMotion())
      toast.animate(
        [
          {
            opacity: 0,
            translate:
              toast.dataset.attached === "true"
                ? `0px ${(toast.dataset.placement === "above" ? 1 : -1) * (toast.offsetHeight / 2 + 10)}px`
                : "0px 6px",
            scale: toast.dataset.attached === "true" ? 0.94 : 0.97,
          },
          { opacity: 1, translate: "0px 0px", scale: 1 },
        ],
        { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" },
      );
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dismissNotice(toast), 5000);
  }
  function positionNotice() {
    for (const toast of shadow.querySelectorAll<HTMLElement>(
      ".floating-notice",
    )) {
      const p = noticePositions.get(toast);
      if (!p) continue;
      const target = p.anchor ? locateAnchor(p.anchor) : null;
      const card =
        !account && dialogKey === p.cardKey ? dialogs.firstElementChild : null;
      const rect = card?.getBoundingClientRect();
      if (rect) {
        toast.style.maxWidth = `${Math.min(360, rect.width, innerWidth - 24)}px`;
        p.left = rect.left;
        p.top = rect.top;
        p.offsetX = rect.left - (target?.x ?? 0);
        p.offsetY = rect.top - (target?.y ?? 0);
        p.scrollX = scrollX;
        p.scrollY = scrollY;
      }
      const left = rect
        ? rect.left + (rect.width - toast.offsetWidth) / 2
        : target
          ? target.x + p.offsetX
          : p.left + p.scrollX - scrollX;
      const above =
        !!rect && rect.bottom + 10 + toast.offsetHeight > innerHeight - 12;
      toast.dataset.placement = above ? "above" : "below";
      const top = rect
        ? above
          ? rect.top - toast.offsetHeight - 10
          : rect.bottom + 10
        : target
          ? target.y + p.offsetY
          : p.top + p.scrollY - scrollY;
      const attached = String(!!rect);
      const changed =
        toast.dataset.attached !== undefined &&
        toast.dataset.attached !== attached;
      const previous = changed ? toast.getBoundingClientRect() : null;
      const move = noticeMoves.get(toast);
      if (
        move &&
        (changed ||
          Math.abs(move.left - left) > 0.5 ||
          Math.abs(move.top - top) > 0.5)
      ) {
        move.animation.cancel();
        noticeMoves.delete(toast);
      }
      toast.dataset.attached = attached;
      Object.assign(toast.style, {
        left: `${left}px`,
        top: `${top}px`,
        bottom: "auto",
        transform: "none",
        transformOrigin: rect ? (above ? "50% 100%" : "50% 0%") : "0% 0%",
      });
      if (
        previous &&
        !toast.dataset.closing &&
        !reducedMotion()
      ) {
        const animation = toast.animate(
          [
            { left: `${previous.left}px`, top: `${previous.top}px` },
            { left: `${left}px`, top: `${top}px` },
          ],
          { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" },
        );
        noticeMoves.set(toast, { animation, left, top });
      }
    }
  }
  function fail(reason: unknown) {
    if (
      destroyed ||
      (reason instanceof DOMException && reason.name === "AbortError")
    )
      return;
    error =
      reason instanceof Error
        ? reason.message
        : "Something went wrong. Try again.";
    notify(error);
  }
  function run(action: () => Promise<unknown>) {
    void action().catch(fail);
  }
  // Account panels load with the dialog, keeping them out of the first bundle.
  function later(slot: HTMLElement, panel: Promise<HTMLElement>) {
    void panel
      .then((node) => {
        if (slot.isConnected) slot.replaceWith(node);
      })
      .catch(fail);
    return slot;
  }
  const tokensAllowed = () =>
    account && apiTokens && !options.onboarding && !!api.user?.verified && api.user.id.startsWith("google:");
  function closeTokens() {
    tokenView?.dispose();
    tokenView = tokenLoad = tokenApi = undefined;
  }
  function openTokens() {
    tokenApi = api;
    renderDialog();
    dialogs.querySelector(".account-dialog")!.scrollTop = 0;
  }
  // API tokens load as their own chunk the first time the view opens.
  function tokensPanel() {
    if (tokenView) return tokenView;
    const client = api;
    tokenLoad ??= import("./account-tokens.js").then(
      ({ accountTokens }) => {
        if (tokenApi !== client) return el("div");
        tokenView = accountTokens(client, options.project, () => {
          closeTokens();
          renderDialog();
          dialogs.querySelector<HTMLElement>('[data-focus-key="account-tokens"]')?.focus();
        });
        tokenView.focusStart();
        return tokenView;
      },
      (reason) => {
        tokenLoad = tokenApi = undefined;
        renderDialog();
        throw reason;
      },
    );
    return later(el("p", "account account-usage-status", "Loading API tokens…"), tokenLoad);
  }
  function usagePanel(path?: string) {
    return later(
      el("section", "account-usage"),
      import("./onboarding.js").then(({ accountUsage }) =>
        accountUsage(api, path, true, localSite && channel === "local"),
      ),
    );
  }
  // Retry from the start if the project config never loaded.
  // Held for at least 600ms, so a quick failure still reads as a retry.
  function retryConnection() {
    const load = projectLoaded ? refresh() : loadProject();
    return Promise.allSettled([load, new Promise((done) => setTimeout(done, 600))]).then(([result]) => {
      if (result.status === "rejected") loadFailed(result.reason);
    });
  }
  // A failed load says so plainly and offers the retry; a sign-in problem keeps its own message.
  function loadFailed(reason: unknown) {
    if (accessError) return fail(reason);
    if (destroyed || (reason instanceof DOMException && reason.name === "AbortError")) return;
    const { kind, title } = connectionIssue(reason);
    // An open, empty list already says this with its own Try again.
    if (expanded && !threads.length) return;
    notify(`${title}.`, kind === "server" || kind === "unreachable" ? { label: "Try again", run: retryConnection } : undefined);
    if (activeNotice) activeNotice.dataset.connection = "";
  }
  async function mutate(action: () => Promise<void>) {
    if (pending) return;
    pending = true;
    error = "";
    renderDialog();
    try {
      await action();
      while (refreshing && !destroyed)
        await new Promise((resolve) => setTimeout(resolve, 20));
      await refresh();
    } finally {
      pending = false;
      render();
    }
  }
  const visibleThreads = (items: Thread[]) =>
    items
      .map((thread) => ({
        ...thread,
        comments: thread.comments.filter(
          (comment) => comment.body !== "[Comment deleted]",
        ),
      }))
      .filter((thread) => thread.comments.length > 0);
  let polling: ReturnType<typeof adaptivePolling> | undefined;
  let lastRefresh: Thread[] | undefined;
  let lastRefreshRevision = -1;
  async function refresh() {
    if (destroyed || refreshing || optimistic.busy || options.onboarding)
      return;
    const revision = optimistic.revision;
    const client = api;
    const token = client.token;
    const session = sessionRevision;
    refreshing = true;
    try {
      const response = await client.list();
      if (
        destroyed ||
        client !== api ||
        session !== sessionRevision ||
        token !== client.token ||
        optimistic.busy ||
        revision !== optimistic.revision
      )
        return;
      if (
        response === lastRefresh &&
        revision === lastRefreshRevision &&
        connection === "Live"
      )
        return false;
      lastRefresh = response;
      lastRefreshRevision = revision;
      knownThreads = true;
      const next = visibleThreads(response);
      const changed = JSON.stringify(next) !== JSON.stringify(threads);
      const recovered = connection !== "Live";
      accessError = "";
      if (projectLoaded) issue = null;
      connection = issue ? "Offline" : "Live";
      if (selected && !next.some((thread) => thread.id === selected))
        selected = null;
      if (changed) optimistic.replace(next, revision);
      else if (recovered) {
        renderList();
        renderToolbar();
      }
      // A linked comment may only be readable after a sign-in.
      if (changed || rememberedView) void openDeepLink();
      return changed;
    } catch (reason) {
      if (
        destroyed ||
        client !== api ||
        session !== sessionRevision ||
        (reason instanceof DOMException && reason.name === "AbortError")
      )
        return;
      if (token !== client.token) hydrateThreads();
      if (
        reason instanceof ApiError &&
        (reason.status === 401 || reason.status === 403) &&
        reason.code !== "site_not_approved"
      ) {
        accessError = reason.message;
        selected = null;
        lastRefresh = undefined;
        optimistic.replace([], revision);
      }
      issue = accessError ? null : connectionIssue(reason);
      connection = "Offline";
      renderList();
      renderToolbar();
      throw reason;
    } finally {
      if (client === api && session === sessionRevision) refreshing = false;
    }
  }
  // Design mode frames the page beside the inspector so the panel never covers
  // what you pick. The floating layout returns on exit and isn't saved.
  function syncDesignFrame(open = designActive && expanded) {
    if (!open && designMoved) {
      designMoved = false;
      sidebarPlacement = savedSidebarPlacement;
      positionSidebar();
    }
    if (designFrame === open || (open && (!canFrame || compactSidebar || sidebarMode !== "edge"))) return;
    designFrame = open;
    if (compactSidebar) sidebarMode = "edge";
    else setSidebarMode(open ? "background" : "edge", true);
  }
  // Frame view lives on the open sidebar. Commenting keeps it; the floating
  // sidebar (or one Design mode framed for a moment) still steps aside.
  const inFrame = () => expanded && !edgeSidebar && !compactSidebar && !designFrame;
  function setMode(value: boolean) {
    cancelThreadRequest();
    cancelPinMove();
    if (options.onboarding) return;
    if (designActive) {
      setDesignMode(false);
      if (!value) return;
    }
    commentMode = value;
    if (value) {
      revealComments();
      live.textContent = "Click an element or drag to mark an area.";
      if (canAttachImage()) void loadSnapshot().catch(() => {});
    }
    if (expanded && !inFrame()) toggleExpanded(false);
    const restore = value ? (parkedDraft ?? recoveredDrafts.shift()) : null;
    if (restore) {
      draft = restore.anchor;
      draftText = restore.text;
      parkedDraft = null;
      selected = null;
      account = false;
      mode = false;
      render();
      dialogs.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      return;
    }
    mode = value;
    polling?.wake(false);
    hidden = false;
    account = false;
    if (value) {
      selected = null;
      draft = null;
    }
    render();
  }
  /** Focus must not drop to the page when Palette's chrome re-renders: stay on the toolbar button it started on, else land on one that shows. */
  function keepFocus(origin: HTMLElement | null, leaveList?: boolean) {
    let tries = 0;
    const settle = () => {
      const now = shadow.activeElement;
      if (now && now.getClientRects().length && !(leaveList && sidebar.contains(now))) return;
      // A re-render replaces the button, so its stand-in is found by name.
      const shown = [...toolbar.querySelectorAll<HTMLElement>("button, [tabindex]")].filter((node) => node.getClientRects().length);
      const back = shown.find((node) => node === origin) ?? shown.find((node) => origin?.ariaLabel && node.ariaLabel === origin.ariaLabel);
      if (!back && ++tries < 30) return void requestAnimationFrame(settle);
      (back ?? shown[0])?.focus({ preventScroll: true });
    };
    requestAnimationFrame(settle);
  }
  function setDesignInspector(open: boolean) {
    if (!designActive || open === expanded) return;
    if (open) syncDesignFrame(true);
    toggleExpanded(open, true);
    if (!open) syncDesignFrame();
  }
  function toggleReviewPanel() {
    if (designActive) setDesignInspector(!expanded);
    else toggleExpanded(!expanded);
  }
  function setDesignMode(value: boolean) {
    if (options.onboarding || !!draft || value === designActive || (value && !designEnabled)) return;
    const origin = shadow.activeElement as HTMLElement | null;
    if (value) {
      cancelThreadRequest();
      cancelPinMove();
      designReturnExpanded = expanded;
      designReturnScrollTop = sidebar.querySelector<HTMLElement>(".list")?.scrollTop ?? 0;
      designController?.setReturnAction(null);
      designActive = true;
      if (expanded) {
        undockEdgeTabs();
        toggleExpanded(false, true);
      }
      mode = commentMode = account = hidden = designDragged = false;
      if (designController) designController.setActive(true);
      else void ensureDesignController();
      render();
      if (origin && shadow.activeElement !== origin) keepFocus(toolbar.querySelector('[data-menu-item="design"]') ?? origin, true);
      return;
    }
    queuedDesignPick = null;
    const reopen = designReturnExpanded;
    if (!reopen || !inFrame()) setDesignInspector(false);
    designActive = false;
    designController?.setActive(false);
    designController?.setReturnAction(null);
    designReturnExpanded = null;
    if (reopen) {
      if (expanded) render();
      else toggleExpanded(true, true);
      const list = sidebar.querySelector<HTMLElement>(".list");
      if (list) list.scrollTop = designReturnScrollTop;
    } else render();
    const back = selected && dialogs.querySelector<HTMLElement>('[aria-label="Comment actions"]');
    if (back) back.focus({ preventScroll: true });
    else if (origin) {
      const button = toolbar.querySelector<HTMLElement>('[data-menu-item="design"]');
      if (button) button.focus({ preventScroll: true });
      else keepFocus(origin, true);
    }
  }
  let mobileEnterFrame = 0;
  function syncResponsiveSidebar() {
    const next = isCompactReview(innerWidth, innerHeight);
    if (next === compactSidebar) return;
    shadow.append(sidebar);
    stopLayoutMotion();
    stopEdgeMotion(true);
    clearEdgeRows();
    undockEdgeTabs();
    compactSidebar = next;
    if (!next) {
      toolbar.style.translate = "";
      if (!toolbarPlacement) toolbar.style.bottom = "";
    }
    edgeSidebar = !next && sidebarMode === "edge";
    sidebar.removeAttribute("style");
    syncEdgeMode();
    appliedViewport = "";
    render();
  }
  let appliedScale = 1;
  let appliedViewport = "";
  const screenHeight = () => Math.min(innerHeight, window.visualViewport?.height ?? innerHeight);
  const mobileViewportBottom = () => (window.visualViewport?.offsetTop ?? 0) + screenHeight() - innerHeight;
  function setMobilePanelOrigin() {
    const panelHeight = Math.max(1, screenHeight() * 0.9);
    const bottom = mobileViewportBottom();
    const pill = drawerShell().getBoundingClientRect();
    host.style.setProperty("--mobile-pill-x", `${pill.left + pill.width / 2 - innerWidth / 2}px`);
    host.style.setProperty("--mobile-pill-y", `${pill.bottom - (innerHeight + bottom - 6)}px`);
    host.style.setProperty("--mobile-pill-scale-x", String(Math.max(0.01, pill.width / Math.max(1, innerWidth - 24))));
    host.style.setProperty("--mobile-pill-scale-y", String(Math.max(0.01, pill.height / panelHeight)));
  }
  function restorePage() {
    for (const restore of fixedHeaders.values()) restore();
    fixedHeaders.clear();
    restoreSurface();
    restoreBody();
    restoreHtml();
  }
  function scalePage(allowShell = false) {
    const zoom = htmlZoom();
    const viewportHeight = isCompactReview(
      innerWidth,
      innerHeight,
    )
      ? screenHeight()
      : innerHeight;
    const viewportKey = `${innerWidth}:${innerHeight}:${viewportHeight}:${zoom}:${expanded}:${account}:${sidebarMode}:${designActive}:${window.visualViewport?.offsetTop ?? 0}`;
    if (appliedViewport === viewportKey) return;
    if (!compactSidebar) stopLayoutMotion();
    appliedViewport = viewportKey;
    host.style.zoom = String(1 / zoom);
    host.style.width = `${innerWidth}px`;
    pins.style.opacity = "";
    if (edgeSidebar || compactSidebar) {
      if (shell && shellReady) return leaveShell();
      // The edge sidebar floats over the live page: never frame or zoom it.
      pageMotion?.cancel();
      pageTransitioning = false;
      const scroll = framed ? surface.scrollTop * zoom : null;
      if (framed) {
        restorePage();
        appliedScale = 1;
      }
      if (scroll !== null)
        scrollTo({ top: scroll, behavior: "instant" });
      // Preserve the fixed bottom inset when Safari's top chrome resizes.
      host.style.height = compactSidebar ? `${innerHeight}px` : "";
      host.style.top = compactSidebar ? "" : "0px";
      if (compactSidebar) {
        const bottom = mobileViewportBottom();
        toolbar.style.translate = `0 ${bottom}px`;
        host.style.setProperty("--mobile-panel-height", `${Math.max(1, viewportHeight * 0.9)}px`);
        host.style.setProperty("--mobile-panel-bottom", `${-bottom}px`);
      }
      host.classList.toggle("review-open", expanded);
      framed = false;
      framePortals();
      frameControls?.update(null);
      pins.style.clipPath = "";
      Object.assign(catcher.style, {
        left: "",
        top: "",
        width: "",
        height: "",
      });
      return;
    }
    const scroll = framed && !laidViewport
      ? surface.scrollTop
      : scrollY / (zoom * appliedScale);
    const wasFramed = framed;
    const before = framed
      ? surface.getBoundingClientRect()
      : { left: 0, top: 0, width: innerWidth };
    pageMotion?.cancel();
    pageTransitioning = false;
    const layout = reviewLayout(
      innerWidth,
      viewportHeight,
      expanded,
      innerHeight,
      account,
      // Always fit the whole page beside the sidebar; app shells sized to the
      // viewport otherwise lose their left edge (navigation) off-screen.
      true,
      options.frame?.scale === true,
    );
    // Keep an active viewport's document and edits when Design expands the canvas.
    const canvasViewport = designActive && !expanded && !!viewport && wantsViewport();
    const useFrame = layout.framed || canvasViewport;
    const scaled = options.frame?.scale === true;
    const area = { left: layout.left, top: layout.top, width: layout.visibleWidth, height: layout.height };
    const box = { left: area.left / zoom, top: area.top / zoom, width: area.width / zoom, height: area.height / zoom };
    // Keep the browser window's layout and start Design at CSS pixel scale.
    const windowSize = [innerWidth / zoom, innerHeight / zoom];
    const view = canvasViewport
      ? frameView(box, windowSize, true)
      : scaled
      ? { ...box, scale: 1, pan: false }
      : (frameControls?.view(box, windowSize) ?? frameView(box, windowSize, designActive));
    // At the window's own size the page in place already matches a real viewport, so the
    // single-copy shell waits for Frame to open at a saved size or for an explicit menu choice.
    const reloads = shellWanted && !shell;
    const canEnterShell = allowShell && frameControls && !frameControls.fitsWindow;
    if (useFrame && !scaled && wantsViewport() && (!reloads || canEnterShell)) {
      if (reloads) enterShell();
      else openViewport();
    } else if (shell && shellReady) return leaveShell();
    else if (viewport) closeViewport();
    const inViewport = useFrame && !scaled && viewportShown;
    // The viewport iframe pans inside its own port, never the document.
    const pan = useFrame && !scaled && view.pan && !inViewport;
    frameArea = layout.framed && !scaled ? area : null;
    host.style.setProperty("--review-viewport-height", `${viewportHeight}px`);
    host.style.height = `${viewportHeight}px`;
    host.style.top = "";
    host.classList.toggle("review-open", expanded);
    host.classList.toggle("design-active", designActive);
    if (inViewport && viewport) {
      // This page stays as it was beneath the iframe; leave a placeholder frame first.
      if (wasFramed && !laidViewport) {
        restorePage();
        scrollTo({ left: frameBox.pan ? 0 : scrollX, top: scroll * zoom, behavior: "instant" });
      }
      html.style.overflow = "hidden";
      appliedScale = 1;
      frameBox = {
        left: view.left,
        top: view.top,
        width: Math.min(box.width, view.width * view.scale),
        height: Math.min(box.height, view.height * view.scale),
        logical: [view.width, view.height],
        pan: false,
      };
      viewport.place({
        left: frameBox.left * zoom,
        top: frameBox.top * zoom,
        width: frameBox.width * zoom,
        height: frameBox.height * zoom,
        logical: frameBox.logical,
        scale: view.scale,
        pan: view.pan,
        canvas: canvasViewport,
      });
    } else if (useFrame) {
      appliedScale = scaled ? layout.scale : view.scale;
      const effective = appliedScale * zoom;
      // Native client coordinates stay in viewport CSS pixels. Reflow by
      // default so host handlers can use local CSS dimensions without scaling;
      // a chosen viewport larger than the box is scaled only to fit it.
      frameBox = scaled
        ? {
            left: layout.left / zoom,
            top: layout.top / zoom,
            width: (innerWidth / zoom) * appliedScale,
            height: layout.height / zoom,
            logical: [innerWidth / zoom, layout.height / effective],
            pan: false,
          }
        : {
            left: view.left,
            top: view.top,
            width: view.width * view.scale,
            height: view.height * view.scale,
            logical: [view.width, view.height],
            pan,
          };
      // A 100% frame larger than its stage stays fixed and pans inside it (see panFrame).
      Object.assign(surface.style, {
        position: "fixed",
        transform: appliedScale !== 1 ? `scale(${appliedScale})` : savedStyle.transform,
        transformOrigin: "top left",
        left: `${frameBox.left}px`,
        top: `${frameBox.top}px`,
        width: `${scaled ? innerWidth / zoom : view.width}px`,
        boxSizing: "border-box",
        height: `${scaled ? layout.height / effective : view.height}px`,
        paddingBottom: savedStyle.paddingBottom,
        zoom: savedStyle.zoom,
        overflow: scaled ? "hidden auto" : "auto",
        borderRadius: `${12 / effective}px`,
        background: pageBackground,
        borderRight: savedStyle.borderRight,
        borderBottom: savedStyle.borderBottom,
        clipPath: savedStyle.clipPath,
      });
      for (const header of surface.querySelectorAll<HTMLElement>("header")) {
        if (
          !fixedHeaders.has(header) &&
          getComputedStyle(header).position === "fixed"
        ) {
          fixedHeaders.set(header, preserveFrameStyles(header, ["position", "margin-bottom"]));
          header.style.position = "sticky";
          header.style.marginBottom = `-${header.offsetHeight}px`;
        }
      }
      html.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      html.style.background = document.body.style.background = "#080808";
      surface.scrollTop = scroll;
    } else {
      restorePage();
      if (framed && !laidViewport) scrollTo({ left: scrollX, top: scroll * zoom, behavior: "instant" });
      appliedScale = 1;
      frameBox.pan = false;
    }
    laidViewport = inViewport;
    framed = useFrame;
    framePortals();
    if (frameArea) loadFrameControls();
    frameControls?.update(frameArea, zoom);
    if (!useFrame && options.drawerContainer?.isConnected) {
      const rect = options.drawerContainer.getBoundingClientRect();
      drawerContainerCenter = rect.width
        ? rect.left + rect.width / 2
        : undefined;
    }
    if (
      useFrame !== wasFramed &&
      !switchingSidebar &&
      !restoring &&
      !reducedMotion()
    ) {
      pins.style.opacity = "0";
      pageTransitioning = true;
      if (options.frame?.scale === true) {
        const after = useFrame
          ? surface.getBoundingClientRect()
          : { left: 0, top: 0, width: innerWidth };
        // Translate in page pixels before the frame's own scale.
        const start = `translate(${(before.left - after.left) / zoom}px, ${(before.top - after.top) / zoom}px) scale(${(appliedScale * before.width) / after.width})`;
        surface.style.transformOrigin = useFrame ? "top left" : `0 ${scroll}px`;
        if (!useFrame) {
          html.style.background = document.body.style.background = "#080808";
          surface.style.background = pageBackground;
          // Short pages still need to cover the viewport while the frame expands.
          const minHeight = getComputedStyle(surface).minHeight;
          surface.style.minHeight = `max(${minHeight === "auto" ? "0px" : minHeight}, ${innerHeight / zoom}px)`;
        }
        pageMotion = surface.animate(
          [{ transform: start }, { transform: `translate(0px, 0px) scale(${appliedScale})` }],
          { duration: 250, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
        );
      } else pageMotion = fadePage();
      const currentMotion = pageMotion;
      void currentMotion.finished.then(() => {
        if (destroyed || pageMotion !== currentMotion) return;
        currentMotion.cancel();
        pageMotion = undefined;
        pageTransitioning = false;
        if (!framed) restorePage();
        pins.style.opacity = "";
        framePortals();
        portalFrame.reposition();
        geometry();
      }).catch(() => {});
    }
    // Pins and picking follow the visible frame, which a fitted viewport may not fill.
    // A panned frame shows only where it overlaps its stage.
    const clip = (start: number, size: number, from: number, length: number) => {
      const low = Math.max(start, from);
      return [low, Math.max(0, Math.min(start + size, from + length) - low)];
    };
    const [visibleLeft, visibleWidth] = clip(frameBox.left * zoom, frameBox.width * zoom, area.left, area.width);
    const [visibleTop, visibleHeight] = clip(frameBox.top * zoom, frameBox.height * zoom, area.top, area.height);
    const visible = scaled
      ? { left: layout.visibleLeft, top: layout.visibleTop, width: layout.visibleWidth, height: layout.visibleHeight }
      : { left: visibleLeft, top: visibleTop, width: visibleWidth, height: visibleHeight };
    pins.style.clipPath = useFrame
      ? `inset(${visible.top}px ${innerWidth - visible.left - visible.width}px ${viewportHeight - visible.top - visible.height}px ${visible.left}px)`
      : "";
    Object.assign(
      catcher.style,
      useFrame
        ? {
            left: `${visible.left}px`,
            top: `${visible.top}px`,
            width: `${visible.width}px`,
            height: `${visible.height}px`,
          }
        : { left: "", top: "", width: "", height: "" },
    );
  }
  let dockedToolbarStyles: Pick<CSSStyleDeclaration, "left" | "top" | "bottom" | "transform"> | undefined;
  function dockEdgeTabs() {
    if (designActive) return;
    if (toolbar.dataset.edgeTabs !== "true")
      dockedToolbarStyles = rememberStyles(toolbar, ["left", "top", "bottom", "transform"]);
    Object.assign(toolbar.style, { left: "", top: "", bottom: "", transform: "" });
    if (toolbar.parentElement !== sidebar) sidebar.append(toolbar);
    toolbar.dataset.edgeTabs = "true";
    if (expanded) toolbar.dataset.edgeOrient = "horizontal";
    else delete toolbar.dataset.edgeOrient;
  }
  function undockEdgeTabs() {
    if (toolbar.dataset.edgeTabs === "true") {
      Object.assign(toolbar.style, dockedToolbarStyles);
      dockedToolbarStyles = undefined;
    }
    delete toolbar.dataset.edgeTabs;
    delete toolbar.dataset.edgeOrient;
    if (toolbar.parentElement === sidebar) live.before(toolbar);
  }
  // An open sidebar shows the selected thread in place of its list; new
  // comments, the compact sheet and a closed sidebar keep the floating card.
  function threadPanel() {
    return selected && !account && !draft && expanded && !compactSidebar && !designActive && !options.onboarding
      ? sidebar.querySelector<HTMLElement>(".panel")
      : null;
  }
  function placeDialogs(panel: HTMLElement | null) {
    const parent = panel ?? (edgeSidebar && account ? sidebar : shadow);
    if (dialogs.parentNode !== parent)
      parent === shadow ? pinPreview.before(dialogs) : parent.append(dialogs);
    dialogs.classList.toggle("thread-pane", !!panel);
    sidebar.querySelector(".panel")?.toggleAttribute("data-thread", !!panel);
  }
  function drawerShell() {
    return (
      toolbar.querySelector<HTMLElement>(".morphing-menu__shell") ?? toolbar
    );
  }
  function drawerMenu() {
    return toolbar.querySelector<HTMLElement>(".morphing-menu");
  }
  function drawerBar() {
    return toolbar.querySelector<HTMLElement>(".morphing-menu__bar");
  }
  function edgeRows() {
    return [
      ...sidebar.querySelectorAll<HTMLElement>(
        ".panel-head, .panel .empty, .thread-card",
      ),
    ];
  }
  function trackEdge(motion: ReturnType<typeof animate>) {
    edgeMotions.push(motion);
    return motion;
  }
  function clearEdgeRows() {
    for (const row of edgeRows())
      Object.assign(row.style, { opacity: "", transform: "", filter: "" });
    grip.style.opacity = "";
  }
  function pinEdgeBox(
    box: { left: number; top: number; width: number; height: number },
    radius: string,
  ) {
    for (const animation of sidebar.getAnimations()) animation.cancel();
    Object.assign(sidebar.style, {
      transition: "none", transform: "none", translate: "none", opacity: "1",
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
      borderRadius: radius,
    });
  }
  function releaseEdgeBox() {
    Object.assign(sidebar.style, { width: "", height: "", borderRadius: "", transform: "", opacity: "" });
    if (edgeSidebar) positionSidebar();
    void sidebar.offsetWidth;
    sidebar.style.transition = "";
  }
  function clearEdgeSurface(menu = drawerMenu()) {
    delete sidebar.dataset.morphing;
    delete toolbar.dataset.edgeSurface;
    delete toolbar.dataset.edgeMorph;
    delete toolbar.dataset.hidden;
    if (menu) menu.style.transition = "";
  }
  function stopEdgeMotion(release = false) {
    edgeMorphGeneration += 1;
    for (const motion of edgeMotions) motion.stop();
    edgeMotions = [];
    const wasMorphing = edgeMorphing;
    edgeMorphing = false;
    if (release) sidebar.toggleAttribute("data-tips-ready", expanded);
    if (!release || !wasMorphing) return;
    clearEdgeSurface();
    undockEdgeTabs();
    clearEdgeRows();
    releaseEdgeBox();
  }
  function morphEdgeSidebar(
    opening: boolean,
    interrupted: boolean,
    openingPill?: {
      left: number;
      top: number;
      width: number;
      height: number;
    } | null,
  ) {
    const closingRect = sidebar.getBoundingClientRect();
    const closingFrom = opening
      ? null
      : {
          left: closingRect.left,
          top: closingRect.top,
          width: closingRect.width,
          height: closingRect.height,
          radius: sidebar.style.borderRadius || "16px",
        };
    stopEdgeMotion(false);
    if (closingFrom) pinEdgeBox(closingFrom, closingFrom.radius);
    const generation = edgeMorphGeneration;
    edgeMorphing = true;
    const menu = drawerMenu();
    if (menu) menu.style.transition = "none";
    const bar = drawerBar();
    const shell = drawerShell();
    let settled = false;
    const held = !opening && !!shadow.activeElement?.closest(".toolbar, .edge-sidebar");
    const finish = () => {
      if (settled || generation !== edgeMorphGeneration || destroyed) return;
      settled = true;
      edgeMorphing = false;
      clearEdgeSurface(menu);
      if (!opening) {
        clearEdgeRows();
        sidebar.style.opacity = "0";
        undockEdgeTabs();
        // Closing the panel never drops focus to the page.
        if (held && !shadow.activeElement) focusAfterThread("");
      }
      releaseEdgeBox();
      if (opening) sidebar.dataset.tipsReady = "";
    };
    const reduced =
      restoring || reducedMotion();
    if (opening) {
      const visual = interrupted ? sidebar.getBoundingClientRect() : null;
      const radius = sidebar.style.borderRadius || "16px";
      sidebar.style.transition = "none";
      sidebar.style.width = "";
      sidebar.style.height = "";
      sidebar.style.borderRadius = "";
      sidebar.style.transform = "none";
      const liveDrawer = shell.getBoundingClientRect();
      const drawer =
        !interrupted && openingPill && openingPill.width > 0
          ? openingPill
          : liveDrawer;
      if (!interrupted && drawer.width > 0)
        drawerHome = {
          left: drawer.left,
          top: drawer.top,
          width: drawer.width,
          height: drawer.height,
        };
      dockEdgeTabs();
      delete sidebar.dataset.morphing;
      positionSidebar();
      const destination = sidebar.getBoundingClientRect();
      sidebar.dataset.morphing = "true";
      if (
        reduced ||
        drawer.width <= 0 ||
        destination.width <= 0 ||
        (interrupted && !visual)
      ) {
        finish();
        return;
      }
      const pillRadius = `${drawer.height / 2}px`;
      if (interrupted && visual) pinEdgeBox(visual, radius);
      else pinEdgeBox(drawer, pillRadius);
      edgeRows().forEach((row, index) => {
        row.style.opacity = "0";
        row.style.transform = "translateY(48px)";
        row.style.filter = "blur(4px)";
        trackEdge(
          animate(
            row,
            { opacity: 1, y: 0, filter: "blur(0px)" },
            {
              ...drawerRowEnter,
              delay: drawerRowEnterDelay + index * drawerRowStagger,
            },
          ),
        );
      });
      grip.style.opacity = "0";
      trackEdge(
        animate(
          grip,
          { opacity: 1 },
          { ...drawerRowEnter, delay: drawerRowEnterDelay },
        ),
      );
      const springToPanel = () => {
        if (generation !== edgeMorphGeneration || destroyed) return;
        // Rest padding has to be in place for the grow, or the last frame
        // uses the pill padding and snaps when the motion ends.
        delete sidebar.dataset.morphing;
        const from = sidebar.getBoundingClientRect();
        const spring = trackEdge(
          animate(
            sidebar,
            {
              left: [`${from.left}px`, `${destination.left}px`],
              top: [`${from.top}px`, `${destination.top}px`],
              width: [`${from.width}px`, `${destination.width}px`],
              height: [`${from.height}px`, `${destination.height}px`],
              borderRadius: [sidebar.style.borderRadius || "16px", "16px"],
            },
            drawerExpandSpring,
          ),
        );
        void spring.finished.then(finish).catch(() => {
          if (generation === edgeMorphGeneration) finish();
        });
      };
      if (interrupted || drawer.height > drawer.width + 8) {
        springToPanel();
        return;
      }
      const size = compressedDrawerSize(
        bar?.offsetWidth || drawer.width,
        bar?.offsetHeight || drawer.height,
      );
      const compressed = boxFromAnchor(
        drawer.left + drawer.width / 2,
        drawer.top + drawer.height,
        size.width,
        size.height,
      );
      const from = sidebar.getBoundingClientRect();
      const compression = trackEdge(
        animate(
          sidebar,
          {
            left: [`${from.left}px`, `${compressed.left}px`],
            top: [`${from.top}px`, `${compressed.top}px`],
            width: [`${from.width}px`, `${compressed.width}px`],
            height: [`${from.height}px`, `${compressed.height}px`],
          },
          drawerExpandCompress,
        ),
      );
      void compression.finished.then(springToPanel).catch(() => {});
      return;
    }
    const visual = closingFrom ?? sidebar.getBoundingClientRect();
    const radius = closingFrom?.radius || sidebar.style.borderRadius || "16px";
    delete toolbar.dataset.hidden;
    sidebar.dataset.morphing = "true";
    dockEdgeTabs();
    const docked = toolbar.getBoundingClientRect();
    const drawer = drawerHome ?? {
      left: (innerWidth - (docked.width || 228)) / 2,
      top: innerHeight - 24 - (docked.height || 52),
      width: docked.width || 228,
      height: docked.height || 52,
    };
    if (reduced || drawer.width <= 0 || visual.width <= 0) {
      finish();
      return;
    }
    pinEdgeBox(visual, radius);
    for (const row of edgeRows()) {
      trackEdge(
        animate(row, { opacity: 0, y: 16, filter: "blur(2px)" }, drawerRowExit),
      );
    }
    trackEdge(animate(grip, { opacity: 0 }, drawerRowExit));
    const collapse = trackEdge(
      animate(
        sidebar,
        {
          left: [`${visual.left}px`, `${drawer.left}px`],
          top: [`${visual.top}px`, `${drawer.top}px`],
          width: [`${visual.width}px`, `${drawer.width}px`],
          height: [`${visual.height}px`, `${drawer.height}px`],
          borderRadius: [radius, `${drawer.height / 2}px`],
        },
        drawerCollapse,
      ),
    );
    void collapse.finished.then(finish).catch(() => {
      if (generation === edgeMorphGeneration) finish();
    });
  }
  function toggleExpanded(value: boolean, keepOpenState = false) {
    if (!value && !keepOpenState && (rememberedView || (threadRequest && !threadRequest.opened))) cancelThreadRequest();
    if (value !== expanded) cancelPinMove();
    // Opening the list is a request to see comments again.
    if (value && !designActive) revealComments();
    stopLayoutMotion();
    const opening = value && !expanded;
    expanded = value;
    if (!restoring) polling?.wake(opening);
    delete sidebar.dataset.tipsReady;
    sidebar.toggleAttribute("data-tips-restored", restoring);
    if (!options.onboarding && !keepOpenState) openStore.set(value);
    if (value) mode = false;
    if (!value) {
      clearTimeout(accountOpenTimer);
      accountOpenTimer = 0;
      account = false;
      hoverCard = focusCard = "";
      setHot();
    }
    if (compactSidebar) {
      cancelAnimationFrame(mobileEnterFrame);
      setMobilePanelOrigin();
      if (opening && !restoring && !reducedMotion())
        host.dataset.mobileEntering = "";
      else delete host.dataset.mobileEntering;
      hidden = false;
      scalePage();
      render();
      presence.show();
      presence.update();
      if (host.dataset.mobileEntering !== undefined)
        mobileEnterFrame = requestAnimationFrame(() => {
          delete host.dataset.mobileEntering;
        });
      return;
    }
    if (edgeSidebar) {
      const interrupted = edgeMorphing;
      const openingPill = value ? drawerShell().getBoundingClientRect() : null;
      if (!value) delete toolbar.dataset.edgeOrient;
      toolbarPlacement = value ? toolbarPlacement : savedToolbarPlacement;
      dockCenter = undefined;
      hidden = false;
      // Hold placement until the morph reads the open rect. render() would
      // otherwise park the sidebar before the close animation starts.
      edgeMorphing = true;
      const menu = drawerMenu();
      if (menu) menu.style.transition = "none";
      presence.show();
      scalePage();
      render();
      morphEdgeSidebar(value, interrupted, openingPill);
      presence.update();
      return;
    }
    const before = toolbar.getBoundingClientRect();
    toolbarPlacement = value ? undefined : savedToolbarPlacement;
    dockCenter = undefined;
    hidden = false;
    scalePage(opening);
    render();
    dockMotion?.stop();
    toolbar.style.translate = "0px 0px";
    const after = toolbar.getBoundingClientRect();
    if (!restoring && !reducedMotion()) {
      dockMotion = animate(
        toolbar,
        {
          translate: [
            `${before.left - after.left}px ${before.top - after.top}px`,
            "0px 0px",
          ],
        },
        { type: "spring", stiffness: 680, damping: 32, mass: 0.55 },
      );
    }
    presence.show();
    presence.update();
  }
  function dismiss() {
    cancelThreadRequest();
    cancelPinMove();
    commentMode = false;
    clearTimeout(accountOpenTimer);
    accountOpenTimer = 0;
    if (account) {
      run(saveProfile);
      submitAfterIdentity = null;
      account = false;
      render();
      return;
    }
    // Closing a thread from inside it hands focus back to its pin; the redraw keeps it there.
    const closing = selected;
    const refocus =
      !!closing &&
      (dialogs.contains(shadow.activeElement) ||
        !!shadow.activeElement?.closest(".toolbar, .pins"));
    if (closing && dialogs.contains(shadow.activeElement)) focusAfterThread();
    selected = null;
    draft = null;
    account = false;
    editing = null;
    error = "";
    mode = false;
    render();
    // The redraw can replace the control that held focus; land on the pin, else the toolbar.
    if (refocus && !shadow.activeElement) focusAfterThread(closing);
  }
  // The pin may be culled offscreen; the toolbar is then the nearest place to land.
  function focusAfterThread(id = selected, offscreen = false) {
    const pin = id && !offscreen ? pins.querySelector<HTMLElement>(`[data-thread="${CSS.escape(id)}"]`) : null;
    (pin ?? toolbar.querySelector<HTMLElement>("button, [tabindex]"))?.focus({ preventScroll: true });
  }
  function dismissToolbar() {
    // Hide feedback without discarding pending Design previews.
    designReturnExpanded = null;
    queuedDesignPick = null;
    designActive = false;
    designController?.setActive(false);
    syncDesignFrame();
    dismiss();
    if (expanded) toggleExpanded(false);
    mode = false;
    commentMode = false;
    hidden = true;
    toolbarDismissed = true;
    try {
      sessionStorage.setItem(toolbarDismissKey, "1");
    } catch {
      /* Keep the dismissal in memory when session storage is blocked. */
    }
    render();
  }
  function revealComments() {
    if (!commentsHidden) return;
    commentsHidden = false;
    revealExpanded = false;
    try {
      forget(sessionStorage, visibilityKey);
    } catch {
      /* Comments stay shown for this page. */
    }
    live.textContent = "Comments shown";
    const scroll = revealScroll;
    revealScroll = 0;
    if (scroll)
      requestAnimationFrame(() => {
        const list = sidebar.querySelector<HTMLElement>(".list");
        if (list) list.scrollTop = scroll;
      });
  }
  /** Manual only: nothing reveals hidden comments except the reviewer. */
  function setCommentsHidden(value: boolean) {
    if (value === commentsHidden || destroyed || options.onboarding || (value && designActive)) return;
    if (!value) {
      const reopen = revealExpanded && !expanded;
      revealComments();
      if (reopen) toggleExpanded(true);
      else render();
      if (rememberedView) void openDeepLink();
      return;
    }
    cancelPinMove();
    commentsHidden = true;
    try {
      sessionStorage.setItem(visibilityKey, "1");
    } catch {
      /* Keep comments hidden in memory when session storage is blocked. */
    }
    live.textContent = "Comments hidden";
    mode = commentMode = false;
    clearTimeout(accountOpenTimer);
    accountOpenTimer = 0;
    account = false;
    const reopen = expanded;
    if (reopen) {
      revealScroll = sidebar.querySelector<HTMLElement>(".list")?.scrollTop ?? 0;
      toggleExpanded(false, true);
    } else render();
    revealExpanded = reopen;
  }
  function restoreToolbar() {
    toolbarDismissed = false;
    hidden = false;
    try {
      forget(sessionStorage, toolbarDismissKey);
    } catch {
      /* The toolbar remains visible for this page session. */
    }
    render();
  }
  // A thread a phone opens from the comment list keeps the list's dark surface.
  let sheetFromList = false;
  function selectThread(thread: Thread, retained = false) {
    if (!retained) cancelThreadRequest();
    cancelPinMove();
    revealComments();
    // Opening from the list keeps keyboard focus in the sidebar.
    focusBack = !!shadow.activeElement?.matches(":focus-visible") && sidebar.contains(shadow.activeElement);
    commentMode = false;
    clearTimeout(accountOpenTimer);
    accountOpenTimer = 0;
    if (!retained && !here(thread)) {
      const url = new URL(thread.page, location.origin);
      url.searchParams.set("comment", thread.id);
      void go(url);
      return;
    }
    if (!retained) {
      cancelledLinks.delete(thread.id);
      threadRequest = { id: thread.id, inspect: false, pending: false, rejected: false, opened: true };
    }
    openingPreview = previewThread === thread.id && !pinPreview.hidden;
    if (openingPreview) hidePreview(true);
    selected = thread.id;
    draft = null;
    account = false;
    editing = null;
    error = "";
    mode = false;
    const fromMobileSidebar = compactSidebar && expanded;
    sheetFromList = fromMobileSidebar;
    if (fromMobileSidebar) toggleExpanded(false);
    const rect = onThreadPage(thread) ? locateAnchor(thread.anchor) : null;
    const view = screenHeight();
    // On a phone the thread docks at the bottom: bring a low target up above it.
    if (
      rect?.attached &&
      !openingPreview &&
      (fromMobileSidebar || !compactSidebar || rect.y > view * 0.4)
    )
      (framed ? surface : window).scrollBy({
        top:
          (rect.y - view * (compactSidebar ? 0.2 : 0.35)) /
          (framed ? appliedScale * htmlZoom() : 1),
        behavior: compactSidebar && !reducedMotion()
          ? "smooth"
          : "instant",
      });
    render();
  }
  function filtered() {
    const anchors = anchorPass(), current = page();
    return threads
      .filter(
        (t) =>
          (filter === "all" || t.resolved === (filter === "resolved")) &&
          (!tagFilter || !!t.tags?.includes(tagFilter)) &&
          (!search ||
            t.comments.some((c) =>
              `${c.body} ${c.author.name}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            ) ||
            t.page.toLowerCase().includes(search.toLowerCase())) &&
          (allPages || here(t, anchors.resolve, current)),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  // Help lists the toolbar's current commands with their configured keys, the current
  // mode's groups first. More, the Design empty state and ? open it; ? closes it again.
  function openShortcutHelp() {
    void import("./shortcut-help.js").then(({ showShortcutHelp }) => showShortcutHelp(shadow, [
      ...helpItems.map(({ id, label, shortcut, group }) => ({ label: id === "design" ? "Design mode" : label, shortcut, group: group === "Comments & view" ? "Comments" : "General" })),
      { label: "Restore feedback", shortcut: shortcuts.restore, group: "General" },
    ], designEnabled, designActive ? "design" : commentMode ? "comment" : undefined, designKeys, canFrame));
  }
  function renderToolbar() {
    toolbar.style.display = toolbarDismissed && !designActive ? "none" : "";
    presence.update();
    const layout = reviewLayout(innerWidth, innerHeight, expanded);
    const viewportCenter = designActive && layout.desktop
      ? (innerWidth - layout.right) / 2
      : layout.dockCenter;
    if (compactSidebar) {
      undockEdgeTabs();
      Object.assign(toolbar.style, {
        left: "50%",
        top: "auto",
        bottom: "calc(16px + env(safe-area-inset-bottom,0px))",
        transform: "translateX(-50%)",
      });
    } else if (edgeSidebar) {
      // The drawer owns its placement at the edge; the background dock spring
      // does not apply in edge mode. Skip while a morph owns left/top/size.
      if (!edgeMorphing) {
        delete toolbar.dataset.hidden;
        if (expanded && !designActive) dockEdgeTabs();
        else {
          undockEdgeTabs();
          if (toolbarPlacement) placeToolbar(toolbarPlacement);
        }
        positionSidebar();
      }
    } else {
      delete toolbar.dataset.hidden;
      const container =
        !expanded && options.drawerContainer?.isConnected
          ? options.drawerContainer.getBoundingClientRect()
          : undefined;
      if (container?.width && !pageTransitioning)
        drawerContainerCenter = container.left + container.width / 2;
      const halfWidth = toolbar.offsetWidth / 2;
      const nextCenter =
        container?.width && drawerContainerCenter !== undefined
          ? Math.max(
              16 + halfWidth,
              Math.min(
                innerWidth - 16 - halfWidth,
                drawerContainerCenter,
              ),
            )
          : viewportCenter;
      if (toolbarPlacement) placeToolbar(toolbarPlacement);
      else if (nextCenter !== dockCenter) {
        const rect = toolbar.getBoundingClientRect();
        const previousCenter = rect.left + rect.width / 2;
        dockMotion?.stop();
        toolbar.style.top = "";
        toolbar.style.bottom = "";
        toolbar.style.left = `${nextCenter}px`;
        toolbar.style.translate = "0px 0px";
        if (
          dockCenter !== undefined &&
          !reducedMotion()
        ) {
          dockMotion = animate(
            toolbar,
            {
              translate: [
                `${previousCenter - nextCenter}px ${rect.top - toolbar.getBoundingClientRect().top}px`,
                "0px 0px",
              ],
            },
            { type: "spring", stiffness: 680, damping: 32, mass: 0.55 },
          );
        }
        dockCenter = nextCenter;
      }
    }
    const glyph = (name: keyof typeof icons) => ({ glyph: name });
    const items: ToolbarMenuItem[] = [
      {
        id: "browse",
        label: "Browse website",
        group: "Modes",
        shortcut: shortcuts.browse,
        icon: glyph("pointer"),
        onSelect: () => setMode(false),
      },
      {
        id: "comment",
        label: "Add comment",
        group: "Modes",
        shortcut: shortcuts.comment,
        icon: glyph("comment"),
        onSelect: () => setMode(!commentMode),
      },
      ...(designEnabled
        ? [
            {
              id: "design",
              label: designActive ? "Exit design mode" : "Design mode",
              group: "Modes",
              shortcut: shortcuts.design,
              icon: glyph("design"),
              onSelect: () => setDesignMode(!designActive),
            },
          ]
        : []),
      {
        id: "comments",
        group: "Comments & view",
        label: designActive ? expanded ? "Close inspector" : "Open inspector" : options.onboarding ? expanded ? "Close project panel" : "Project settings" : expanded ? "Close comments panel" : "All comments",
        shortcut: options.onboarding ? null : shortcuts.comments,
        count: designActive || options.onboarding || expanded ? undefined : threads.filter(t => !t.resolved).length,
        icon: glyph("expand"),
        onSelect: toggleReviewPanel,
      },
      {
        id: "account",
        group: "Account & help",
        label: api.user
          ? `${api.user.name} · Account`
          : options.onboarding?.inProject
            ? "Set up inline feedback"
            : "Enter your name",
        icon: { user: api.user },
        onSelect: () => {
          if (account || accountOpenTimer) {
            clearTimeout(accountOpenTimer);
            accountOpenTimer = 0;
            account = false;
            render();
          } else openAccount();
        },
      },
      {
        id: "copy-prompts",
        group: "Comments & view",
        keepOpenOnSelect: true,
        label:
          copiedPrompt === "all"
            ? "Copied prompt"
            : "Copy comments for agent",
        icon: glyph(copiedPrompt === "all" ? "check" : "copy"),
        showInBar: false,
        onSelect: () => run(() => copyPrompt("all")),
      },
      // Switch between the floating sidebar and Frame (page beside comments).
      // Design mode manages its own Frame while active, so the switch waits.
      ...(canFrame && !compactSidebar && !designActive
        ? [
            {
              id: "layout",
              group: "Comments & view",
              label: sidebarMode === "edge" ? "Frame view" : "Floating view",
              icon: glyph("expand"),
              showInBar: false,
              onSelect: () => setSidebarMode(sidebarMode === "edge" ? "background" : "edge"),
            },
          ]
        : []),
      {
        id: "dismiss",
        group: "Feedback",
        label: "Dismiss feedback",
        icon: glyph("close"),
        onSelect: dismissToolbar,
      },
      {
        id: "visibility",
        group: "Comments & view",
        label: commentsHidden ? "Show comments" : "Hide comments",
        shortcut: shortcuts.visibility,
        icon: glyph("comment"),
        showInBar: false,
        onSelect: () => setCommentsHidden(!commentsHidden),
      },
      {
        id: "pin-size",
        group: "Comments & view",
        label: `Pin size: ${pinSizeNames[pinSize]}`,
        icon: glyph("pointer"),
        showInBar: false,
        children: pinSizes.map((size) => ({
          id: `pin-size-${size}`,
          label: pinSizeNames[size],
          icon: glyph("check"),
          checked: size === pinSize,
          onSelect: () => setPinSize(size),
        })),
      },
    ];
    items.push({ id: "shortcuts", group: "Account & help", label: "Keyboard shortcuts", icon: glyph("info"), showInBar: false,
      onSelect: openShortcutHelp,
    });
    helpItems = items;
    if (connection === "Offline")
      items.push({
        id: "retry",
        label: `${issue?.title ?? "Offline"} · Retry`,
        icon: glyph("info"),
        showInBar: false,
        onSelect: retryConnection,
      });
    const menu = options.onboarding
      ? items.filter((item) => item.id === "account" || item.id === "comments")
      : items;
    // Setup keeps its account and project controls whatever the configured order.
    const bar = toolbarLayout(
      options.onboarding ? defaultToolbarItems : toolbarItems,
      (id) => id === "more" || menu.some((item) => item.id === id),
    );
    // A configured toolbar can omit these controls. While designing, keep both ways off the canvas reachable.
    if (designActive) for (const id of ["design", "comments"]) {
      if (!bar.includes(id)) bar.push(id);
    }
    if (!bar.length) toolbar.style.display = "none";
    toolbarRoot.render({
      items: menu,
      bar,
      alignEnd:
        expanded && edgeSidebar
          ? false
          : !!toolbarPlacement && toolbarPlacement.y > innerHeight / 2,
      edge:
        expanded && edgeSidebar
          ? "bottom"
          : (toolbarPlacement?.edgeX ??
            toolbarPlacement?.edgeY ??
            (toolbarPlacement && toolbarPlacement.y < innerHeight / 2
              ? "top"
              : "bottom")),
      activeId: designActive ? "design" : commentMode ? "comment" : "browse",
      label: "Website review",
      moreLabel: "More review tools",
    });
  }

  function setPinSize(size: PinSize) {
    if (size === pinSize || destroyed) return;
    pinSize = size;
    try {
      localStorage.setItem(pinSizeKey, size);
    } catch {
      /* Keep the preference in memory when storage is blocked. */
    }
    live.textContent = `Pin size: ${pinSizeNames[size]}`;
    pinSnapshot = "";
    renderPins();
    renderToolbar();
  }
  // Auto is full while commenting or with the sidebar open, dots while browsing.
  const pinDensity = () =>
    pinSize === "auto" ? (mode || commentMode || expanded ? "full" : "dot") : pinSize;
  // Collapsed pins expand when the pointer comes within 24px. Distance is
  // measured to the pin's current box, so an expanded pin keeps itself open.
  let nearPoint: { x: number; y: number } | null = null;
  let nearFrame = 0;
  function markNear() {
    nearFrame = 0;
    for (const pin of pins.querySelectorAll<HTMLElement>(":scope > .pin")) {
      const box = pin.getBoundingClientRect();
      const near =
        !!nearPoint &&
        Math.hypot(
          Math.max(box.left - nearPoint.x, 0, nearPoint.x - box.right),
          Math.max(box.top - nearPoint.y, 0, nearPoint.y - box.bottom),
        ) <= 24;
      pin.toggleAttribute("data-near", near);
    }
  }
  // Unread dots breathe for three 1.8s cycles when they first appear, then
  // rest until another unread thread arrives.
  const breathed = new Set<string>();
  let breatheStart = 0;
  let breatheTimer = 0;
  function breathe(visible: Thread[]) {
    let fresh = false;
    for (const thread of visible)
      if (unread(thread) && !breathed.has(thread.id)) fresh = !!breathed.add(thread.id);
    if (!fresh || reducedMotion()) return;
    breatheStart = performance.now();
    pins.style.setProperty("--pin-breathe-delay", "0ms");
    pins.dataset.breathe = "";
    clearTimeout(breatheTimer);
    breatheTimer = setTimeout(() => delete pins.dataset.breathe, 5400);
  }
  let pinSnapshot = "";
  // Threads on this page whose element can no longer be found or is not visible.
  const detachedThreads = new Set<string>();
  const pageLabels = new Map<string, Promise<string>>();
  function updateCardPage(item: Element, thread: Thread) {
    const route = item.querySelector<HTMLAnchorElement>(".page");
    if (!route) return;
    const url = new URL(thread.page, location.origin).href;
    // All-pages threads read "All pages"; the link and its detail stay on their own page.
    const everywhere = everyPage(thread);
    const ownPage = thread.page === page();
    route.href = url;
    route.title = url;
    route.setAttribute("aria-label", `Open page: ${url}`);
    const row = route.closest<HTMLElement>(".card-page-row")!;
    row.hidden = ownPage && !everywhere;
    row.querySelector(".card-page-url")!.textContent = url;
    const key = everywhere ? "" : url;
    if (route.dataset.url !== key) {
      route.dataset.url = key;
      const fallback = everywhere ? "All pages" : readablePageLabel(new URL(url));
      route.textContent = fallback;
      if (options.pageLabel && !everywhere) {
        let label = pageLabels.get(url);
        if (!label) {
          label = Promise.resolve().then(() => options.pageLabel!(new URL(url)))
            .then(value => value?.trim() || fallback, () => fallback);
          pageLabels.set(url, label);
        }
        void label.then(value => {
          if (!destroyed && route.dataset.url === url) route.textContent = value;
        });
      }
    }
    const status = item.querySelector<HTMLElement>(".card-status")!;
    status.textContent = thread.resolved ? "Resolved" : detachedThreads.has(thread.id) && ownPage ? "Not found on page" : "";
    status.hidden = !status.textContent;
    item.classList.toggle("resolved", thread.resolved);
    item.classList.toggle("active", selected === thread.id);
    item.querySelector(".thread-card")!.setAttribute("aria-description", [everywhere && "All pages", url, status.textContent].filter(Boolean).join(" · "));
  }
  let pinsScrolling = false;
  let pinScrollTimer = 0;
  // Drawn pins and areas with the anchor and point they were drawn at, so a scroll can
  // slide them with their targets each frame instead of rebuilding them.
  // They move by a composited offset: moving left/top would count as layout shift on the host.
  // A stack rests at a percentage offset; the scroll delta adds to it instead of replacing it.
  let pinTracks: [HTMLElement, Anchor, { x: number; y: number }, string[]][] = [];
  const track = (node: HTMLElement, anchor: Anchor, at: { x: number; y: number }) =>
    pinTracks.push([node, anchor, at, node.style.translate.split(" ").filter(Boolean).map((part) => (part === "0" ? "0px" : part))]);
  // A pin over a selection's corner handle steps sideways, away from it, so the handle stays reachable
  // and the pin never rises into the quick bar. Reads rects once per pass; runs only with a selection outlined.
  let nudgeFrame = 0;
  const nudgeWatch = new MutationObserver(() => {
    if (handleHeld()) return;
    nudgeFrame ||= requestAnimationFrame(() => { nudgeFrame = 0; nudgePins(); });
  });
  let nudgeGeometry: Element | null = null, nudgeSpacing: Element | null = null, nudgeSheet: Element | null = null;
  nudgeWatch.observe(shadow, { childList: true });
  nudgeWatch.observe(pins, { childList: true });
  abort.signal.addEventListener("abort", () => nudgeWatch.disconnect());
  function nudgePins() {
    const surface = shadow.querySelector(".design-geometry"), spacing = shadow.querySelector(".design-spacing");
    if (surface && surface !== nudgeGeometry) {
      nudgeGeometry = surface;
      nudgeWatch.observe(surface, { attributes: true, subtree: true, attributeFilter: ["style", "hidden", "data-on"] });
    }
    if (spacing && spacing !== nudgeSpacing) {
      nudgeSpacing = spacing;
      nudgeWatch.observe(spacing, { attributes: true, subtree: true, attributeFilter: ["style", "hidden"] });
    }
    // A pin partly under the phone inspector can't be tapped cleanly.
    const sheet = compactSidebar ? shadow.querySelector<HTMLElement>(".design-inspector") : null;
    if (sheet && sheet !== nudgeSheet) {
      nudgeSheet = sheet;
      nudgeWatch.observe(sheet, { attributes: true, attributeFilter: ["style", "hidden", "data-state"] });
    }
    const under = sheet?.dataset.state === "active" ? sheet.getBoundingClientRect() : null;
    // Judged on the pins' final boxes, so one the handle nudge moves into the sheet's footprint (grab strip included) is taken out too.
    const cover = (again: boolean) => {
      for (const item of pins.children as Iterable<HTMLElement>) {
        const rect = under && item.getBoundingClientRect();
        const hit = !!rect && rect.left < under!.right && rect.right > under!.left && rect.top < under!.bottom && rect.bottom > under!.top;
        // The second look only adds: a pin out under the sheet stays out even once nudged clear.
        if (hit || !again) item.toggleAttribute("data-covered", hit);
      }
    };
    cover(false);
    const frame = surface?.matches("[data-on]:not([hidden])") ? surface.querySelector<HTMLElement>(".design-geometry__frame") : null;
    const items = [...pins.querySelectorAll<HTMLElement>(":scope > :is(.pin, .pin-stack)")];
    const box = frame?.getClientRects().length ? frame.getBoundingClientRect() : null;
    if (!box && !items.some(item => item.hasAttribute("data-pin-passive") || item.style.getPropertyValue("--nudge") || item.style.getPropertyValue("--nudge-y"))) return;
    const phoneBox = box && matchMedia("(pointer:coarse)").matches ? box : null;
    if (phoneBox && pinsScrolling) return;

    const reach = 10;
    type Area = Box & { band?: boolean };
    const areas: Area[] = !box ? [] : [...shadow.querySelectorAll<HTMLElement>(".design-geometry__handle, .design-spacing__handle, .design-spacing__band[data-kind=padding]")]
      .filter(node => node.getClientRects().length)
      .map(node => Object.assign(node.getBoundingClientRect().toJSON(), { band: node.matches(".design-spacing__band") }))
      .concat([[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]].map(([x, y]) => new DOMRect(x - reach, y - reach, 2 * reach, 2 * reach)))
      .concat(under ? [under] : []);
    const across = box ? (box.left + box.right) / 2 : 0;
    const vw = innerWidth, vh = innerHeight;

    const intersection = (a: Box, b: Box) =>
      Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
      Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const offset = (r: Box, x: number, y: number): Box =>
      ({ left: r.left + x, right: r.right + x, top: r.top + y, bottom: r.bottom + y });
    const onScreen = (r: Box) => r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
    const fits = (r: Box) => r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh;

    const rects = items.map(item => item.getBoundingClientRect());
    const bases = rects.map((rect, index) => offset(rect,
      -(parseFloat(items[index].style.getPropertyValue("--nudge")) || 0),
      -(parseFloat(items[index].style.getPropertyValue("--nudge-y")) || 0)));
    // Keep unplaced marks available, then reserve each placed pin's visible box.
    const occupied = new Map<number, Box>();
    if (phoneBox) bases.forEach((base, index) => {
      if (!items[index].hasAttribute("data-covered") && onScreen(base)) occupied.set(index, base);
    });
    let touchObstacles: Box[] | null | undefined;
    const shifts = items.map((item, index): [number, number, "passive"?] => {
      if (item.hasAttribute("data-covered")) return [0, 0];
      const base = bases[index];
      const geometry = areas.filter(o => !o.band || base.top >= 0);
      if (!geometry.some(o => intersection(base, o)) && !(phoneBox && intersection(base, phoneBox))) return [0, 0];
      const distance = (dx: number, dy: number) => {
        const inward = (base.left + base.right) / 2 < across ? dx > 0 : dx < 0;
        return Math.abs(dx) + Math.abs(dy) * 1.5 + (inward ? 0.5 : 0);
      };
      if (phoneBox) {
        occupied.delete(index);
        if (touchObstacles === undefined) {
          const controls = pinHostControls(pageDocument(), host);
          touchObstacles = controls && [
            ...controls.map(screenRect),
            ...Array.from(shadow.querySelectorAll(".design-quickbar:not([hidden]),.design-spacing__route:not([hidden]),.toolbar,.pin-cluster > summary"), screenRect),
          ].filter(r => r.width && r.height && onScreen(r));
        }
        const pageControls = touchObstacles;
        if (pageControls) {
          const blockers = [phoneBox, ...geometry, ...occupied.values(), ...pageControls];
          // Each collision suggests stepping flush with one of its four sides.
          const place = (pin: Box): [number, number] | undefined => {
            const candidates: [number, number, number][] = [[0, 0, 0]];
            const seen = new Set(["0,0"]);
            const add = (x: number, y: number) => {
              const key = `${x},${y}`;
              if (seen.has(key)) return;
              seen.add(key);
              candidates.push([x, y, distance(x, y)]);
            };
            for (let tried = 0; candidates.length && tried < 96; tried++) {
              candidates.sort((a, b) => b[2] - a[2]);
              const [x, y] = candidates.pop()!;
              const at = offset(pin, x, y);
              if (!fits(at)) {
                add(x + Math.ceil(Math.max(0, -at.left)) - Math.ceil(Math.max(0, at.right - vw)),
                  y + Math.ceil(Math.max(0, -at.top)) - Math.ceil(Math.max(0, at.bottom - vh)));
                continue;
              }
              const hit = blockers.find(o => intersection(at, o));
              if (!hit) {
                occupied.set(index, at);
                return [x, y];
              }
              add(Math.floor(hit.left - pin.right), y);
              add(Math.ceil(hit.right - pin.left), y);
              add(x, Math.floor(hit.top - pin.bottom));
              add(x, Math.ceil(hit.bottom - pin.top));
            }
          };
          const compact = place(base);
          if (compact) return compact;
        }
        return [0, 0, "passive"];
      }
      const xs = new Set([0]), ys = new Set([0]);
      for (const o of areas) {
        xs.add(Math.floor(o.left - base.right));
        xs.add(Math.ceil(o.right - base.left));
        ys.add(Math.ceil(o.bottom - base.top));
      }
      let best: [number, number] = [0, 0], cost = Infinity;
      for (const dx of xs) for (const dy of ys) {
        const at = offset(base, dx, dy);
        if (!fits(at)) continue;
        const total = distance(dx, dy) + geometry.reduce((sum, o) => sum + intersection(at, o), 0) * 1000;
        if (total < cost) { cost = total; best = [dx, dy]; }
      }
      return best;
    });
    items.forEach((item, index) => {
      const [dx, dy, target] = shifts[index];
      item.toggleAttribute("data-pin-passive", target === "passive");
      for (const [name, amount] of [["--nudge", dx], ["--nudge-y", dy]] as const) {
        const value = amount ? `${Math.round(amount)}px` : "";
        if (item.style.getPropertyValue(name) !== value) item.style.setProperty(name, value);
      }
    });
    cover(true);
  }
  function followPins() {
    const pass = anchorPass();
    // Read every position before writing any, so the writes don't force a layout per pin.
    pinTracks.map(([, anchor]) => pass.locate(anchor)).forEach((rect, index) => {
      const [{ style }, , at, rest] = pinTracks[index];
      style.visibility = rect.attached ? "" : "hidden";
      const dx = rect.x - at.x, dy = rect.y - at.y;
      style.translate = rest.length === 2 ? `calc(${rest[0]} + ${dx}px) calc(${rest[1]} + ${dy}px)` : `${dx}px ${dy}px`;
    });
  }
  // Stacks and collision bubbles load the first time a page has one to draw; until then
  // their pins wait, so a crowded row never flashes uncollapsed.
  let grouping = options.pins?.cluster !== false;
  let pinGroups: typeof import("./pin-groups.js") | undefined;
  let groupsLoading = false;
  function loadGroups() {
    if (groupsLoading) return;
    groupsLoading = true;
    void import("./pin-groups.js")
      .then((module) => (pinGroups = module), () => (grouping = false))
      .then(() => {
        pinSnapshot = "";
        renderPins();
      });
  }
  const pinBounds = () =>
    framed
      ? frameRect()
      : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  // Multi-select: Shift/Cmd/Ctrl-click, Shift+Enter/Space or a long press picks pins for a bulk resolve.
  const picked = new Set<string>(),
    pickCount = el("span"),
    pickBar = el("div", "pick-bar");
  let pickTouch = false;
  pickBar.hidden = true;
  pickBar.setAttribute("role", "group");
  pickBar.setAttribute("aria-label", "Selected comments");
  let lastPicked = "";
  const syncPicks = () => {
    for (const pin of pins.querySelectorAll<HTMLElement>(".pin[data-thread], .menu-action[data-thread]")) {
      const on = picked.has(pin.dataset.thread!);
      pin.classList.toggle("picked", on);
      pin.setAttribute(pin.classList.contains("pin") ? "aria-pressed" : "aria-checked", String(on));
    }
    if (!picked.size) pickTouch = false;
    const count = `${picked.size} selected`;
    if (pickCount.textContent !== count && (picked.size || !pickBar.hidden)) live.textContent = picked.size ? count : "Selection cleared";
    pickCount.textContent = count;
    pickBar.hidden = !picked.size;
    const at = toolbar.getBoundingClientRect();
    Object.assign(pickBar.style, {
      left: `${at.left + at.width / 2}px`,
      top: `${at.top > 64 ? at.top - 56 : at.bottom + 8}px`,
    });
  };
  const clearPicks = () => {
    picked.clear();
    syncPicks();
  };
  const pick = (id: string) => {
    if (!picked.delete(id)) picked.add(id), (lastPicked = id);
    else if (lastPicked === id) lastPicked = [...picked].pop() ?? "";
    syncPicks();
  };
  // After a bulk action, focus goes back to the last pin picked if it is still there, else the toolbar.
  const refocusPick = (id: string) =>
    (pins.querySelector<HTMLElement>(`.pin[data-thread="${CSS.escape(id)}"]`) ?? toolbar.querySelector<HTMLElement>("button, [tabindex]"))?.focus({ preventScroll: true });
  pickBar.append(
    pickCount,
    button("Resolve", () => {
      const list = threads.filter((t) => picked.has(t.id) && !t.resolved);
      if (!list.length) return clearPicks();
      if (!canResolve()) return;
      if (!api.user && (!guests || !guestName.trim())) return toggleResolved(list[0]);
      const last = lastPicked;
      const count = (n: number) => `${n} ${n > 1 ? "threads" : "thread"}`;
      // Announce only once every save has settled; one Undo reopens whatever was resolved.
      void Promise.allSettled(list.map((thread) => setResolved(thread, true))).then((results) => {
        if (destroyed) return;
        const done = list.filter((_, index) => results[index].status === "fulfilled");
        const failed = list.length - done.length;
        if (results.some((r) => r.status === "rejected" && (r.reason as Error)?.name === "AbortError") && !done.length) return;
        const undo = done.length
          ? {
              label: "Undo",
              run: () => run(async () => {
                const reopened = await Promise.allSettled(done.map((thread) => setResolved(thread, false)));
                const stuck = reopened.filter((r) => r.status === "rejected").length;
                if (stuck) throw new Error(`Couldn't reopen ${count(stuck)}. Try again.`);
              }),
            }
          : undefined;
        notify(
          !failed
            ? `${count(done.length)} resolved`
            : done.length
              ? `Couldn't resolve ${count(failed)}; ${done.length} resolved. The others are still open.`
              : `Couldn't resolve ${count(failed)}. They're still open.`,
          undo,
        );
      });
      clearPicks();
      refocusPick(last);
    }, "pick-btn"),
    button("Clear", () => {
      const last = lastPicked;
      clearPicks();
      refocusPick(last);
    }, "pick-btn"),
  );
  shadow.append(pickBar);
  function renderPins(force = false) {
    const off = hidden || commentsHidden;
    if (off) cancelPinMove();
    if (movingThread || (pinsScrolling && !force)) return;
    if (off) {
      pinSnapshot = "";
      hidePreview();
      pins.replaceChildren();
      return;
    }
    const density = pinDensity();
    if (density === "full") delete pins.dataset.size;
    else pins.dataset.size = density;
    const open = threads.find((thread) => thread.id === selected);
    if (open) markRead(open);
    const anchors = anchorPass();
    const currentPage = page();
    const visible = threads.filter(
      (t) =>
        !t.resolved &&
        (!tagFilter || !!t.tags?.includes(tagFilter)) &&
        here(t, anchors.resolve, currentPage),
    );
    if (density === "dot") breathe(visible);
    // Same-target threads share their persistent owner (the anchorTarget adapter's, else
    // Palette's); the page itself is no shared target.
    const owners = new Map<string, Element>();
    const stacks = grouping
      ? pinStacks(visible, (thread) => {
          const element = anchors.resolve(thread.anchor);
          const owner = element && commentAnchorTarget(element, surface, options.anchorTarget);
          if (!owner || owner === surface || owner === document.body) return null;
          owners.set(thread.id, owner);
          return owner;
        })
      : new Map<string, Thread[]>();
    const positions = visible.map((thread) => {
      const rect = anchors.locate(thread.anchor);
      if (rect.y < -rect.height - 40 || rect.y > innerHeight + 40)
        return { thread, rect, blocked: false };
      const target = anchors.resolve(thread.anchor);
      const hit = siteElementAt(rect.x, rect.y);
      const blocked = !!(
        target &&
        hit &&
        !target.contains(hit) &&
        !hit.contains(target)
      );
      return { thread, rect, blocked };
    });
    for (const { thread, rect } of positions) {
      if (detachedThreads.has(thread.id) === !rect.attached) continue;
      if (rect.attached) detachedThreads.delete(thread.id);
      else detachedThreads.add(thread.id);
      const item = shadow.querySelector(
        `.thread-item[data-thread="${CSS.escape(thread.id)}"]`,
      );
      if (item) updateCardPage(item, thread);
    }
    const stale = [...picked].filter((id) => !visible.some((t) => t.id === id));
    if (stale.length) {
      for (const id of stale) picked.delete(id);
      syncPicks();
    }
    const snapshot = JSON.stringify([
      selected,
      density,
      draft && anchors.locate(draft),
      positions.map(({ thread, rect, blocked }) => [
        thread.id,
        rect,
        blocked,
        pinDirection(rect, innerWidth),
        stacks.get(thread.id)?.[0].id,
      ]),
    ]);
    if (snapshot === pinSnapshot) return;
    pinSnapshot = snapshot;
    // A hover card previewing After changes the page itself; keep it open.
    if (!designModule?.isPreviewing(hoverPreviewKey)) hidePreview();
    const focused = shadow.activeElement?.matches(".pins :focus-visible")
      ? (shadow.activeElement as HTMLElement).dataset
      : undefined;
    const listed = pins.querySelector<HTMLElement>(".pin-cluster[open]")?.dataset.cluster;
    pins.replaceChildren();
    pinTracks = [];
    // Rebuilt pins pick up the breath where the previous ones left it.
    if ("breathe" in pins.dataset)
      pins.style.setProperty("--pin-breathe-delay", `${(breatheStart - performance.now()) % 1800}ms`);
    const measured = new Map(
      positions.map((position) => [position.thread.id, position]),
    );
    const bounds = pinBounds();
    // Each unit is a lone pin or a same-target stack at its oldest thread's anchor. Moved
    // pins keep their own place: they never stack or merge.
    const units: PinUnit[] = [];
    const grouped = new Set<Thread[]>();
    for (const { thread, rect, blocked } of positions) {
      // Never draw a pin at stale page coordinates; the sidebar lists it instead.
      if (!rect.attached) continue;
      const group = stacks.get(thread.id);
      const leader = group && measured.get(group[0].id);
      const placement = leader?.rect.attached ? leader : { rect, blocked };
      if (
        placement.rect.y < -placement.rect.height - 40 ||
        placement.rect.y > innerHeight + 40
      )
        continue;
      if (placement.blocked) continue;
      if (rect.width && rect.height) {
        const area = el("div", "area");
        Object.assign(area.style, {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          opacity: thread.id === selected ? "1" : ".45",
        });
        pins.append(area);
        track(area, thread.anchor, rect);
      }
      const stack = leader?.rect.attached ? group! : null;
      if (stack && grouped.has(stack)) continue;
      const at = placement.rect;
      // A stack fans out away from the nearer edge of the page.
      const right = stack
        ? at.x - 9 + Math.min(stack.length, 6) * 38 > bounds.right
        : pinDirection(at, innerWidth) === "right";
      if (stack) grouped.add(stack);
      units.push({
        threads: stack ?? [thread],
        rect: at,
        right,
        owner: stack ? owners.get(stack[0].id) : undefined,
        box: thread.anchor.unstacked || thread.id === selected
          ? null
          : hitArea(at.x, at.y, right, stack ? stackWidth(stack.length, density === "dot" ? 12 : 20) : 24),
      });
    }
    const pinFor = (thread: Thread, rect: (typeof positions)[number]["rect"]) => {
      const number = threads.indexOf(thread) + 1;
      const first = thread.comments[0];
      const pin = button(
        first
          ? `Comment ${number} by ${first.author.name}: ${firstLine(first.body)}`
          : `Comment ${number}`,
        (event?: Event) => {
          if (longPressed) return void (longPressed = false);
          const mouse = event as MouseEvent | undefined;
          if (pickTouch || mouse?.shiftKey || mouse?.metaKey || mouse?.ctrlKey) return pick(thread.id);
          if (picked.size) clearPicks();
          // From the keyboard, land in the reply box; Escape brings focus back here.
          const typed = pin.matches(":focus-visible");
          selectThread(thread);
          if (typed) dialogs.querySelector("textarea")?.focus({ preventScroll: true });
        },
        `pin${thread.id === selected ? " active" : ""}${thread.id === hotCard ? " hot" : ""}${thread.resolved ? " resolved" : ""}${rect.attached ? "" : " detached"}`,
      );
      let longPressed = false,
        holdTimer = 0;
      pin.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "touch") return;
        holdTimer = window.setTimeout(() => {
          longPressed = true;
          pickTouch = true;
          if (!picked.has(thread.id)) pick(thread.id);
        }, 450);
      });
      for (const type of ["pointerup", "pointercancel", "pointerleave"])
        pin.addEventListener(type, () => clearTimeout(holdTimer));
      pin.setAttribute("aria-pressed", String(picked.has(thread.id)));
      pin.classList.toggle("picked", picked.has(thread.id));
      pin.textContent = "";
      // The hover card replaces the native tooltip; aria-label stays.
      pin.title = "";
      pin.toggleAttribute("data-read", !unread(thread));
      if (first) {
        const author = first.author;
        applyAccent(pin, author.accentColor);
        const face = avatar(author);
        face.dataset.initial = initials(author.name).slice(0, 1);
        pin.append(face);
        const photo = pin.querySelector("img");
        if (photo) photo.draggable = false;
      }
      if (thread.resolved) {
        const resolved = el("span", "pin-check");
        resolved.append(icon("check"));
        pin.append(resolved);
      }
      const showPreview = () => {
        if (
          selected ||
          draft ||
          mode ||
          movingThread ||
          draggedPin ||
          previewSuppressed
        )
          return;
        previewClosing = false;
        clearTimeout(previewTimer);
        const wasHidden = pinPreview.hidden || previewThread !== thread.id;
        previewMotion?.cancel();
        previewThread = thread.id;
        pinPreview.replaceChildren();
        const message = thread.comments[0];
        if (!message) return;
        const open = button(
          "Open comment",
          () => selectThread(thread),
          "pin-preview-open",
        );
        open.textContent = "";
        const design = designProposal.test(message.body);
        const summary = el(design ? "div" : "p", "hover-message", commentText(message.body));
        if (design)
          void loadDesignComments().then(({ renderDesignComment }) =>
            renderDesignComment(summary, message.body, {
              key: (hoverPreviewKey = `hover:${message.id}`),
              resolve: (selector) => onThreadPage(thread) ? designTarget(thread.anchor)(selector) : null,
              note: (node, text) => (node.textContent = text),
              compact: true,
              design: options.design,
            }),
          );
        // The design card has its own Before/After buttons, so it sits beside the
        // open button (buttons can't nest) and opens the comment on other clicks.
        open.append(authorRow(message));
        if (design) {
          summary.classList.add("pin-preview-card");
          summary.addEventListener("click", (event) => {
            if (!(event.target as Element).closest(".design-toggle")) selectThread(thread);
          });
        } else open.append(summary);
        // A sibling of the open button: buttons can't nest.
        const resolve = button(
          thread.resolved ? "Reopen comment" : "Resolve comment",
          () => {
            hidePreview();
            toggleResolved(thread);
          },
          "icon pin-preview-resolve",
          "check",
        );
        resolve.disabled = !canResolve();
        pinPreview.append(open, ...(design ? [summary] : []), resolve);
        pinPreview.hidden = false;
        const point = indicatorPoint(pin, rect);
        const right =
          expanded && !compactSidebar
            ? 396
            : 12;
        const place = placeCard(pinEdges(pin), pinPreview.offsetWidth || 320, pinPreview.offsetHeight, {
          left: 12,
          top: 12,
          right: innerWidth - right,
          bottom: framed ? Math.min(innerHeight, frameRect().bottom) - 12 : innerHeight - 92,
        });
        Object.assign(pinPreview.style, {
          left: `${place.x}px`,
          transformOrigin:
            point.x < place.x + 160 ? "top left" : "top right",
          top: `${place.y}px`,
        });
        if (
          wasHidden &&
          !reducedMotion()
        )
          previewMotion = pinPreview.animate(
            [
              { opacity: 0, transform: "translateY(6px) scale(.97)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" },
          );
      };
      // Hover and keyboard focus preview a comment; a tap opens it straight away.
      pin.addEventListener("pointerenter", (event) => event.pointerType != "touch" && showPreview());
      pin.addEventListener("pointermove", (event) => {
        if (
          previewSuppressed &&
          !movingThread &&
          !draggedPin &&
          event.buttons === 0 &&
          (event.movementX || event.movementY)
        ) {
          previewSuppressed = false;
          showPreview();
        }
      });
      pin.addEventListener("focus", () => pin.matches(":focus-visible") && showPreview());
      pin.addEventListener("blur", () => hidePreview());
      pin.addEventListener("pointerleave", () => {
        previewTimer = setTimeout(hidePreview, 120);
      });
      pin.dataset.thread = thread.id;
      return pin;
    };
    const context = {
      root: shadow,
      bounds,
      pin: (thread: Thread) => pinFor(thread, measured.get(thread.id)!.rect),
      summary: (thread: Thread) => firstLine(thread.comments[0]?.body ?? ""),
      open: (thread: Thread) => {
        if (picked.size) clearPicks();
        selectThread(thread);
      },
      picked: (thread: Thread) => picked.has(thread.id),
      pick: (thread: Thread) => pick(thread.id),
      picking: () => pickTouch,
      menu: actionMenu,
    };
    // Pins on distinct targets whose 24px hit areas overlap at the current scale merge.
    for (const members of grouping ? collisions(units.map((unit) => unit.box)) : units.map((_, index) => [index])) {
      const unit = units[members[0]];
      if (members.length > 1 || unit.threads.length > 1) {
        if (!pinGroups) loadGroups();
        else {
          const group = members.length > 1
            ? pinGroups.bubble(members.map((index) => units[index]), members.flatMap((index) => units[index].threads).sort(byAge), context)
            : pinGroups.stack(unit, context);
          pins.append(group);
          track(group, unit.threads[0].anchor, unit.rect);
        }
      } else {
        const pin = context.pin(unit.threads[0]);
        pin.dataset.pointer = unit.right ? "right" : "left";
        Object.assign(pin.style, { left: `${unit.rect.x}px`, top: `${unit.rect.y}px` });
        pins.append(pin);
        track(pin, unit.threads[0].anchor, unit.rect);
      }
    }
    // Keyboard focus survives a redraw; an open bubble list follows its bubble.
    if (focused?.thread || focused?.cluster)
      pins
        .querySelector<HTMLElement>(
          focused.thread ? `.pin[data-thread="${CSS.escape(focused.thread)}"]` : `[data-cluster="${CSS.escape(focused.cluster!)}"]`,
        )
        ?.focus({ preventScroll: true });
    if (listed) pins.querySelector<HTMLDetailsElement>(`[data-cluster="${CSS.escape(listed)}"]`)?.setAttribute("open", "");
    if (pins.dataset.size && nearPoint) markNear();
    if (draft && draft.width > 0 && draft.height > 0) {
      const rect = locateAnchor(draft);
      const area = el("div", "area");
      Object.assign(area.style, {
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${Math.max(8, rect.width)}px`,
        height: `${Math.max(8, rect.height)}px`,
      });
      pins.append(area);
      track(area, draft, rect);
    }
  }
  let copiedPrompt: "all" | "page" | null = null;
  let copiedPromptTimer = 0;
  async function copyPrompt(scope: "all" | "page") {
    // A page prompt includes all-pages threads only where their target exists.
    const prompt = agentPrompt(scope === "page" ? threads.filter((thread) => here(thread)) : threads, {
      ...options,
      origin: location.origin,
      page: scope === "page" ? page() : undefined,
    });
    if (!prompt) {
      notify(
        scope === "page"
          ? "No open comments on this page"
          : "No open comments to copy",
      );
      return;
    }
    await navigator.clipboard.writeText(prompt);
    if (destroyed) return;
    copiedPrompt = scope;
    live.textContent = "Agent prompt copied";
    clearTimeout(copiedPromptTimer);
    renderToolbar();
    renderList();
    copiedPromptTimer = setTimeout(() => {
      copiedPrompt = null;
      renderToolbar();
      renderList();
    }, 2000);
  }
  // Cards still need the tooltip when the comments panel is closed.
  let sidebarTip: { show(target: HTMLElement): void; hide(): void } | undefined;
  /** Give a sidebar control the dark tooltip in place of a native title. */
  const tipFor = (node: HTMLElement) => {
    sidebarTip ??= createSidebarTip();
    node.removeAttribute("title");
    node.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") sidebarTip?.show(node);
    });
    node.addEventListener("focus", () => sidebarTip?.show(node));
    for (const type of ["pointerleave", "blur", "pointerdown"])
      node.addEventListener(type, () => sidebarTip?.hide());
  };
  function createSidebarTip() {
    const tip = el("div", "morphing-menu__tooltip sidebar-tooltip");
    tip.setAttribute("aria-hidden", "true");
    shadow.append(tip);
    let tipTimer = 0;
    let tipWarmUntil = 0;
    const hideTip = () => {
      clearTimeout(tipTimer);
      if (!tip.dataset.open) return;
      delete tip.dataset.open;
      tipWarmUntil = Date.now() + 300;
    };
    abort.signal.addEventListener("abort", () => { clearTimeout(tipTimer); tip.remove(); });
    const showTip = (target: HTMLElement) => {
      clearTimeout(tipTimer);
      const reveal = () => {
        if (!target.isConnected) return;
        const box = target.getBoundingClientRect();
        tip.textContent = target.ariaLabel;
        const half = tip.offsetWidth / 2;
        tip.style.left = `${Math.max(8 + half, Math.min(innerWidth - 8 - half, box.left + box.width / 2))}px`;
        tip.style.top = `${box.bottom + 8}px`;
        tip.dataset.open = "true";
      };
      if (tip.dataset.open || Date.now() < tipWarmUntil) reveal();
      else tipTimer = setTimeout(reveal, 400);
    };
    return { show: showTip, hide: hideTip };
  }
  const dismissedTips = new Set<string>();
  const dismissedTipsKey = "palette:dismissed-tips";
  const tips: [string, string][] = [
    ["copy", "Copy comments for your agent."],
  ];
  if (shortcuts.comment)
    tips.push(["shortcut", `Press ${shortcuts.comment.label} to comment.`]);
  // Empty-state coach marks: persistent tooltips pinned to the buttons they
  // describe. They live on the sidebar so they ride along as it parks/peeks.
  function syncTips(show: boolean) {
    try {
      const stored = JSON.parse(localStorage.getItem(dismissedTipsKey) ?? "[]");
      if (Array.isArray(stored))
        for (const id of stored)
          if (typeof id === "string") dismissedTips.add(id);
    } catch {
      /* Show every tip when storage is blocked. */
    }
    for (const [id, body] of tips) {
      let card = sidebar.querySelector<HTMLElement>(`[data-tip="${id}"]`);
      if (!show || dismissedTips.has(id)) {
        card?.remove();
        continue;
      }
      if (card) continue;
      card = el("div", "morphing-menu__tooltip sidebar-tip");
      card.dataset.tip = id;
      const node = card;
      card.append(
        el("p", "", body),
        button(
          "Dismiss tip",
          () => {
            dismissedTips.add(id);
            try {
              localStorage.setItem(
                dismissedTipsKey,
                JSON.stringify([...dismissedTips]),
              );
            } catch {
              /* Dismissal still lasts for this widget instance. */
            }
            node.dataset.leaving = "";
            setTimeout(() => node.remove(), 150);
          },
          "icon",
          "close",
        ),
      );
      sidebar.append(card);
    }
    pointTips();
  }
  function pointTips() {
    const frame = sidebar.getBoundingClientRect();
    for (const card of sidebar.querySelectorAll<HTMLElement>(".sidebar-tip")) {
      const up = card.dataset.tip === "copy";
      const box = sidebar
        .querySelector(
          up ? ".copy-page-prompt" : '.toolbar [aria-label^="Add comment"]',
        )
        ?.getBoundingClientRect();
      card.hidden = !box?.width;
      if (!box?.width) continue;
      const x = box.left + box.width / 2 - frame.left;
      const left = Math.max(
        12,
        Math.min(frame.width - 12 - card.offsetWidth, x - card.offsetWidth / 2),
      );
      card.style.left = `${left}px`;
      card.style.top = up
        ? `${box.bottom - frame.top + 10}px`
        : `${box.top - frame.top - 10 - card.offsetHeight}px`;
      card.style.setProperty("--caret-x", `${x - left}px`);
    }
  }
  let cleanupIdentity: string | null | undefined;
  let cleanupOwner = false;
  function confirmResolvedCleanup(trigger: HTMLButtonElement) {
    if (!cleanupOwner || optimistic.busy) return;
    const ids = filtered()
      .filter((thread) => thread.resolved)
      .map((thread) => thread.id);
    if (!ids.length) return;
    const prompt = el("div", "cleanup-confirm");
    prompt.popover = "auto";
    prompt.setAttribute("role", "alertdialog");
    prompt.setAttribute("aria-label", "Delete resolved comments permanently");
    prompt.append(
      el(
        "strong",
        "",
        `Delete ${ids.length} resolved ${ids.length === 1 ? "thread" : "threads"}?`,
      ),
      el("p", "", "Their replies will be deleted too. This can’t be undone."),
    );
    const actions = el("div", "cleanup-actions");
    const close = () => {
      prompt.hidePopover();
      trigger.focus({ preventScroll: true });
    };
    actions.append(
      button("Cancel", close, "secondary"),
      button(
        "Delete permanently",
        () => {
          close();
          run(async () => {
            try {
              for (let offset = 0; offset < ids.length; offset += 250) {
                const batch = ids.slice(offset, offset + 250);
                const removed = new Set(batch);
                await optimistic.submit(
                  (state) => state.filter((thread) => !removed.has(thread.id)),
                  async () => {
                    await api.request("project/clear-resolved", "POST", {
                      confirm: options.project,
                      threadIds: batch,
                    });
                  },
                );
              }
            } finally {
              await refresh();
            }
          });
        },
        "secondary destructive",
      ),
    );
    prompt.append(actions);
    sidebar.append(prompt);
    prompt.addEventListener("toggle", () => {
      if (!prompt.matches(":popover-open")) prompt.remove();
    });
    prompt.showPopover();
    const rect = trigger.getBoundingClientRect();
    prompt.style.left = `${Math.max(12, Math.min(rect.right - prompt.offsetWidth, innerWidth - prompt.offsetWidth - 12))}px`;
    prompt.style.top = `${Math.max(12, Math.min(rect.bottom + 8, innerHeight - prompt.offsetHeight - 12))}px`;
    actions.querySelector<HTMLButtonElement>("button")?.focus();
  }
  // Sidebar toggles leave the open card alone; the card's own toggle closes it.
  function setResolved(thread: Thread, resolved: boolean) {
    const wasSelected = selected === thread.id;
    const previous = selected;
    if (wasSelected) selected = resolved ? null : thread.id;
    return saveOptimistic(
      changeThread(thread.id, (current) => ({
        ...current,
        resolved,
        resolvedBy: resolved ? api.user : null,
      })),
      async (id) => {
        if (!api.user) await api.guest(guestName);
        await api.request(`threads/${id(thread.id)}`, "PATCH", { resolved });
      },
      () => {
        if (!selected) selected = previous;
      },
    );
  }
  const canResolve = () => !pending && (guestResolve || !!api.user?.verified);
  function toggleResolved(
    thread: Thread,
    noticeAnchor?: ReturnType<typeof captureNoticePosition>,
  ) {
    if (!api.user && (!guests || !guestName.trim())) {
      openAccount();
      return;
    }
    const was = thread.resolved;
    run(() => setResolved(thread, !was));
    notify(
      was ? "Comment reopened" : "Comment resolved",
      {
        label: "Undo",
        run: () => run(() => setResolved(thread, was)),
      },
      noticeAnchor,
    );
  }
  const listItems = new WeakMap<Thread, HTMLElement>();
  const expandedReplies = new Set<string>();
  /** A thread's one-line summary, as on its list card. */
  function summary(node: HTMLElement, body: string) {
    node.textContent = body;
    if (designProposal.test(body)) {
      node.textContent = "Design change";
      void loadDesignComments().then(({ summarizeDesignComment }) => {
        node.textContent = summarizeDesignComment(body);
      });
    }
    return node;
  }
  function renderList() {
    if (options.onboarding) {
      sidebarTip?.hide();
      sidebar.replaceChildren();
      if (options.onboarding.inProject) return;
      if (expanded) {
        const panel = el("aside", "panel");
        panel.setAttribute("aria-label", "Project settings");
        const head = el("div", "panel-head", "Project settings");
        const content = el("div", "empty");
        content.append(
          el("p", "", "Leave comments on your connected website."),
          button(
            "Manage project",
            () => {
              openAccount();
            },
            "secondary",
          ),
        );
        panel.append(head, content);
        sidebar.append(panel);
      }
      return;
    }
    // Keep outgoing rows intact for the collapse animation; refresh them on open.
    if (!expanded && (edgeSidebar || compactSidebar)) return;
    const existingList = sidebar.querySelector(".list");
    const scroll = existingList?.scrollTop ?? 0;
    const editing = shadow.activeElement?.closest<HTMLElement>(".thread-item");
    const retained = editing?.querySelector(".reply-composer")?.contains(shadow.activeElement)
      ? editing : null;
    const retainedMarker = el("div");
    const focusedSearch =
      shadow.activeElement?.getAttribute("aria-label") === "Search comments";
    const searchCaret = focusedSearch
      ? (shadow.activeElement as HTMLInputElement).selectionStart
      : null;
    if (!expanded && !edgeSidebar && !compactSidebar) {
      sidebarTip?.hide();
      for (const child of [...sidebar.children]) {
        if (!child.matches(".design-inspector")) child.remove();
      }
      return;
    }
    let panel = sidebar.querySelector<HTMLElement>(".panel");
    if (!panel) {
      panel = el("aside", "panel");
      panel.setAttribute("aria-label", "All comments");
      const head = el("div", "panel-head");
      const title = el("div", "row between sidebar-title");
      const filterSlot = el("div", "filter-slot");
      const tools = el("div", "row");
      const setSearch = (open: boolean) => {
        const field = panel!.querySelector<HTMLElement>(
          ".sidebar-search-field",
        )!;
        const trigger = tools.querySelector<HTMLButtonElement>(
          '[aria-label="Search comments"]',
        )!;
        const origin = (open ? trigger : field).getBoundingClientRect();
        searchOpen = open;
        if (!open) {
          search = "";
          field.querySelector("input")!.value = "";
        }
        renderList();
        const destination = (open ? field : trigger).getBoundingClientRect();
        if (!reducedMotion()) {
          field.animate(
            open
              ? [
                  {
                    transform: `translate(${origin.left - destination.left}px, ${origin.top - destination.top}px)`,
                    width: `${origin.width}px`,
                    height: `${origin.height}px`,
                    borderRadius: "50%",
                    opacity: 0.4,
                  },
                  {
                    transform: "none",
                    width: `${destination.width}px`,
                    height: `${destination.height}px`,
                    borderRadius: "10px",
                    opacity: 1,
                  },
                ]
              : [
                  { transform: "none", opacity: 1 },
                  {
                    transform: `translate(${destination.left - origin.left}px, ${destination.top - origin.top}px) scale(.2)`,
                    opacity: 0,
                  },
                ],
            { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" },
          );
        }
        if (open) field.querySelector("input")?.focus();
        else trigger.focus();
      };
      tools.append(
        button(
          "Copy page comments",
          () =>
            filter === "resolved"
              ? confirmResolvedCleanup(
                  panel!.querySelector<HTMLButtonElement>(".copy-page-prompt")!,
                )
              : run(() => copyPrompt("page")),
          "icon copy-page-prompt",
          "copy",
        ),
        el("div", "tag-filter-slot"),
        button(
          "Search comments",
          () => setSearch(true),
          "icon sidebar-search-trigger",
          "search",
        ),
        button("Close sidebar", () => toggleExpanded(false), "icon", "close"),
      );
      const selector = el("div", "sidebar-selector");
      selector.append(filterSlot, el("div", "scope-slot"));
      title.append(selector, tools);
      const searchPanel = el("div", "sidebar-search");
      const searchInner = el("div", "sidebar-search-inner");
      const searchRow = el("div", "sidebar-search-row");
      const field = el("div", "sidebar-search-field");
      const input = el("input");
      input.type = "search";
      input.placeholder = "Search";
      input.setAttribute("aria-label", "Search comments");
      input.addEventListener("input", () => {
        search = input.value;
        renderList();
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          closeSearch();
        }
      });
      field.append(icon("search"), input);
      const closeSearch = () => setSearch(false);
      field.append(
        button("Close search", closeSearch, "icon search-cancel", "close"),
      );
      searchRow.append(field);
      searchInner.append(searchRow);
      searchPanel.append(searchInner);
      head.append(title, searchPanel);
      tools.querySelectorAll("button").forEach(tipFor);
      panel.append(head);
      sidebar.append(panel);
    }
    const copyPage =
      panel.querySelector<HTMLButtonElement>(".copy-page-prompt")!;
    if (filter === "resolved" && cleanupIdentity !== api.token) {
      cleanupIdentity = api.token;
      cleanupOwner = false;
      const identity = cleanupIdentity;
      if (identity)
        void api
          .request("project")
          .then(() => {
            if (api.token !== identity) return;
            cleanupOwner = true;
            renderList();
          })
          .catch(() => {});
    }
    const deleting = filter === "resolved";
    copyPage.disabled =
      deleting && (!cleanupOwner || optimistic.busy || !filtered().length);
    copyPage.classList.toggle("destructive", deleting);
    const copyGlyph = deleting
      ? "trash"
      : copiedPrompt === "page"
        ? "check"
        : "copy";
    if (copyPage.dataset.glyph !== copyGlyph) {
      const previous = copyPage.querySelector("svg:not([data-leaving])");
      const next = icon(copyGlyph);
      const shouldAnimate =
        copyPage.dataset.glyph !== undefined &&
        !reducedMotion();
      copyPage.dataset.glyph = copyGlyph;
      if (shouldAnimate && previous) {
        previous.setAttribute("data-leaving", "true");
        copyPage.append(next);
        const timing = { duration: 200, easing: "cubic-bezier(.22,1,.36,1)" };
        const hidden = {
          opacity: 0,
          transform: "scale(.7)",
          filter: "blur(2px)",
        };
        const visible = {
          opacity: 1,
          transform: "scale(1)",
          filter: "blur(0px)",
        };
        previous
          .animate([visible, hidden], { ...timing, fill: "forwards" })
          .finished.then(() => previous.remove(), () => previous.remove());
        next.animate([hidden, visible], timing);
      } else copyPage.replaceChildren(next);
    }
    copyPage.setAttribute(
      "aria-label",
      deleting
        ? cleanupOwner
          ? "Delete resolved comments permanently"
          : "Project owner only"
        : copiedPrompt === "page"
          ? "Copied prompt"
          : "Copy page comments",
    );
    panel.dataset.search = String(searchOpen);
    panel.querySelector<HTMLElement>(".filter-slot")!.inert = searchOpen;
    panel.querySelector<HTMLElement>(".scope-slot")!.inert = !searchOpen;
    panel.querySelector<HTMLElement>(".sidebar-search-trigger")!.inert =
      searchOpen;
    const searchPanel = panel.querySelector<HTMLElement>(".sidebar-search")!;
    searchPanel.inert = !searchOpen;
    const filterSlot = panel.querySelector<HTMLElement>(".filter-slot")!;
    const knownTags = tagsEnabled
      ? [...new Set(threads.flatMap((t) => t.tags ?? []))].sort()
      : [];
    // A tag that no longer exists on any thread stops filtering.
    if (tagFilter && !knownTags.includes(tagFilter)) tagFilter = "";
    if (filterSlot.dataset.value !== filter) {
      filterSlot.dataset.value = filter;
      filterSlot.replaceChildren(
        selectionMenu(
          "Filter comments",
          [
            ["open", "Comments"],
            ["all", "All comments"],
            ["resolved", "Resolved"],
          ],
          filter,
          (value) => {
            filter = value as typeof filter;
            renderList();
            renderPins();
          },
        ),
      );
    }
    const tagSlot = panel.querySelector<HTMLElement>(".tag-filter-slot");
    const tagKey = `${tagFilter} ${knownTags}`;
    if (tagSlot && tagSlot.dataset.value !== tagKey) {
      tagSlot.dataset.value = tagKey;
      tagSlot.replaceChildren();
      if (knownTags.length) {
        // An icon button beside Search; the menu lists the project's tags.
        const label = tagFilter ? `Filtered by #${tagFilter}` : "Filter by tag";
        const menu = selectionMenu(
          label,
          [["", "All tags"], ...knownTags.map((tag) => [tag, `#${tag}`] as const)],
          tagFilter,
          (value) => {
            tagFilter = value;
            renderList();
            renderPins();
          },
        );
        const trigger = menu.querySelector("summary")!;
        trigger.className = `icon tag-filter-trigger${tagFilter ? " active" : ""}`;
        trigger.setAttribute("aria-label", label);
        trigger.title = label;
        trigger.replaceChildren(icon("tag"));
        tagSlot.append(menu);
      }
    }
    const scopeSlot = panel.querySelector<HTMLElement>(".scope-slot")!;
    if (scopeSlot.dataset.value !== String(allPages)) {
      scopeSlot.dataset.value = String(allPages);
      scopeSlot.replaceChildren(
        selectionMenu(
          "Comment pages",
          [
            ["page", "This page"],
            ["all", "All pages"],
          ],
          allPages ? "all" : "page",
          (value) => {
            allPages = value === "all";
            renderList();
          },
        ),
      );
    }
    const animateRows =
      !compactSidebar &&
      !restoring &&
      !reducedMotion();
    const previous = new Map<string | undefined, number>();
    if (animateRows && existingList) {
      const bounds = existingList.getBoundingClientRect();
      for (const card of existingList.querySelectorAll<HTMLElement>(
        "[data-thread]",
      )) {
        const box = card.getBoundingClientRect();
        if (box.bottom >= bounds.top && box.top <= bounds.bottom)
          previous.set(card.dataset.thread, box.top);
      }
    }
    let list = el("div", "list");
    const rows = filtered();
    if (rows.length > 40) list.dataset.long = "";
    const loading = !knownThreads && connection === "Connecting";
    list.setAttribute("aria-busy", String(loading));
    clearTimeout(listScrollTimer);
    list.addEventListener(
      "scroll",
      () => {
        list.dataset.scrolling = "true";
        clearTimeout(listScrollTimer);
        listScrollTimer = setTimeout(() => {
          delete list.dataset.scrolling;
        }, 800);
      },
      { passive: true },
    );
    for (const thread of rows) {
      const first = thread.comments[0];
      if (!first) continue;
      const cached = listItems.get(thread);
      if (cached) {
        cached
          .querySelector(".thread-card")!
          .classList.toggle("active", selected === thread.id);
        cached.querySelector<HTMLButtonElement>(".card-resolve")!.disabled =
          !canResolve();
        cached.querySelector("small")!.textContent = age(first.createdAt);
        cached.querySelectorAll(".reply-meta small").forEach((node, index) => {
          node.textContent = age(thread.comments[index + 1].createdAt);
        });
        updateCardPage(cached, thread);
        const input = cached.querySelector("textarea");
        if (input && shadow.activeElement !== input)
          requestAnimationFrame(() => input.dispatchEvent(new Event("palette-sync-reply")));
        list.append(cached === retained ? retainedMarker : cached);
        continue;
      }
      const card = button(
        `Open comment by ${first.author.name}`,
        () => selectThread(thread),
        `thread-card${selected === thread.id ? " active" : ""}`,
      );
      card.replaceChildren();
      // The card is named by what it shows (author, age, comment), so screen
      // readers hear the comment too; a native title would paint a browser tooltip.
      card.removeAttribute("title");
      card.removeAttribute("aria-label");
      const header = el("div", "row");
      const status = el("span", "card-status");
      header.append(
        avatar(first.author),
        el("span", "author", first.author.name),
        status,
        el("small", "", age(first.createdAt)),
      );
      const route = el("div", "card-page-row");
      const pageLink = el("a", "page", "Page link");
      pageLink.addEventListener("click", event => {
        event.preventDefault();
        selectThread(thread);
      });
      const copyPage = button("Copy page URL", () => run(async () => {
        await navigator.clipboard.writeText(new URL(thread.page, location.origin).href);
        notify("Page URL copied");
      }), "icon card-page-copy", "copy");
      const fullUrl = el("span", "card-page-url");
      route.append(icon("link"), pageLink, copyPage, fullUrl);
      const preview = summary(el("p", "preview"), first.body);
      card.append(header, preview);
      if (tagsEnabled && thread.tags?.length) {
        const tags = el("div", "card-tags");
        tags.setAttribute("role", "group");
        tags.setAttribute("aria-label", "Tags");
        for (const tag of thread.tags) {
          const chip = el("span", "card-tag", `#${tag}`);
          chip.title = tag;
          tags.append(chip);
        }
        card.append(tags);
      }
      const keep = retained?.dataset.thread === thread.id ? retained : null;
      const item = keep ?? el("div", "thread-item");
      const livePreviews = keep?.querySelector<HTMLElement>(".sidebar-replies");
      const liveComposer = livePreviews?.querySelector(".reply-composer");
      if (keep) for (const child of [...keep.children]) {
        if (child !== livePreviews) child.remove();
      }
      item.dataset.thread = thread.id;
      const quickResolve = button(
        thread.resolved ? "Reopen comment" : "Resolve comment",
        () => toggleResolved(thread),
        "icon card-resolve",
        "check",
      );
      quickResolve.disabled = !canResolve();
      tipFor(quickResolve);
      item.insertBefore(card, livePreviews ?? null);
      item.insertBefore(quickResolve, livePreviews ?? null);
      if (thread.snapshot?.image)
        item.insertBefore(snapshotSlot(0, thread), livePreviews ?? null);
      item.insertBefore(route, livePreviews ?? null);
      updateCardPage(item, thread);
      {
        const previews = livePreviews ?? el("div", "sidebar-replies");
        if (liveComposer) for (const child of [...previews.children]) {
          if (child !== liveComposer) child.remove();
        }
        previews.id = `replies-${thread.id}`;
        previews.setAttribute("role", "group");
        previews.setAttribute("aria-label", `Replies to ${first.author.name}`);
        const count = thread.comments.length === 1 ? "Reply" : `${thread.comments.length - 1} ${thread.comments.length === 2 ? "reply" : "replies"}`;
        const toggle = button(count, () => {
          if (expandedReplies.has(thread.id)) expandedReplies.delete(thread.id);
          else expandedReplies.add(thread.id);
          syncReplies();
        }, "card-reply-toggle");
        toggle.replaceChildren(icon("comment"), el("span", "", count), icon("chevron"));
        toggle.removeAttribute("title");
        toggle.setAttribute("aria-controls", previews.id);
        const syncReplies = () => {
          const open = expandedReplies.has(thread.id);
          previews.hidden = !open;
          toggle.setAttribute("aria-expanded", String(open));
          toggle.setAttribute("aria-label", `${open ? "Hide" : "Show"} ${count}`);
          if (open) requestAnimationFrame(() =>
            previews.querySelector("textarea")?.dispatchEvent(new Event("palette-sync-reply")),
          );
        };
        syncReplies();
        for (const reply of thread.comments.slice(1)) {
          const row = el("div", "sidebar-reply");
          const meta = el("div", "row reply-meta");
          meta.append(
            avatar(reply.author),
            el("span", "author", reply.author.name),
            el("small", "", age(reply.createdAt)),
          );
          row.append(meta, el("p", "", reply.body));
          previews.insertBefore(row, liveComposer ?? null);
        }
        if (!liveComposer) previews.append(composer(thread));
        item.insertBefore(toggle, livePreviews ?? null);
        if (!livePreviews) item.append(previews);
        item.onkeydown = (event) => {
          if (event.key !== "Escape" || !expandedReplies.has(thread.id)) return;
          event.preventDefault();
          event.stopPropagation();
          expandedReplies.delete(thread.id);
          syncReplies();
          toggle.focus({ preventScroll: true });
        };
      }
      listItems.set(thread, item);
      list.append(keep ? retainedMarker : item);
    }
    if (!list.childElementCount) {
      const empty = el("div", "empty");
      if (loading) empty.setAttribute("role", "status");
      empty.append(
        el(
          "strong",
          "",
          accessError
            ? privateProject
              ? "Private project"
              : "Sign in required"
            : connection === "Offline" && issue
              ? issue.title
              : loading
                ? "Loading comments…"
                : search
                  ? "No matching comments"
                  : filter === "resolved"
                    ? "Nothing resolved yet"
                    : "No comments yet",
        ),
      );
      if (accessError) {
        empty.append(el("p", "", accessError));
        if (!api.user?.verified)
          empty.append(button("Sign in", openAccount, "secondary"));
      } else if (connection === "Offline" && issue) {
        // The inline state replaces the connection toast while the list shows it.
        if (expanded && activeNotice?.dataset.connection === "") dismissNotice(activeNotice);
        empty.append(el("p", "", issue.detail));
        const actions = el("div", "empty-actions");
        if (issue.kind === "site")
          actions.append(
            button(
              "Turn on comments",
              () => {
                // The owner approves this site on the Palette service, where
                // sign-in isn't blocked; returning to this tab retries.
                const setup = new URL(
                  "setup",
                  options.endpoint.replace(/\/?$/, "/"),
                );
                setup.searchParams.set("workspace", options.project);
                setup.searchParams.set("site", location.origin);
                window.open(setup, "_blank", "noopener");
              },
              "primary",
            ),
            button(
              "Copy link",
              () =>
                void navigator.clipboard
                  .writeText(location.origin)
                  .then(() => notify("Link copied"))
                  .catch(() => notify(location.origin)),
              "secondary",
            ),
          );
        // Returning focus retries a site approval; other issues need a button.
        if (issue.kind !== "site")
          actions.append(button("Try again", retryConnection, "secondary"));
        empty.append(actions);
      } else if (knownThreads && !search && filter !== "resolved") {
        empty.append(
          button(
            "Add a comment",
            () => {
              if (isCompactReview(innerWidth, innerHeight))
                toggleExpanded(false);
              setMode(true);
            },
            "secondary",
          ),
        );
      }
      list.append(empty);
      list.dataset.empty = "";
    }
    if (threads.length && connection === "Offline")
      list.prepend(
        button("Saved comments · Try again", retryConnection, "secondary"),
      );
    if (existingList && retained && retainedMarker.parentNode === list) {
      // Keep the editing subtree connected: moving it would end native composition.
      for (const child of [...existingList.children]) if (child !== retained) child.remove();
      for (const child of [...list.children]) {
        if (child === retainedMarker) break;
        existingList.insertBefore(child, retained);
      }
      retainedMarker.remove();
      existingList.append(...list.childNodes);
      existingList.setAttribute("aria-busy", String(loading));
      if (rows.length > 40) (existingList as HTMLElement).dataset.long = "";
      else delete (existingList as HTMLElement).dataset.long;
      list = existingList as HTMLDivElement;
    } else if (existingList) existingList.replaceWith(list);
    else panel.append(list);
    syncTips(!!list.querySelector(".empty [aria-label='Add a comment']"));
    requestAnimationFrame(pointTips);
    list.scrollTop = scroll;
    // Cards outdent past the list's scrollbar gutter so their content keeps the panel's grid.
    list.style.setProperty("--palette-scrollbar", `${list.offsetWidth - list.clientWidth}px`);
    if (animateRows) {
      let entered = 0;
      const bounds = list.getBoundingClientRect();
      for (const card of list.querySelectorAll<HTMLElement>("[data-thread]")) {
        const box = card.getBoundingClientRect();
        if (box.bottom < bounds.top || box.top > bounds.bottom) continue;
        const oldTop = previous.get(card.dataset.thread);
        const delta = oldTop === undefined ? 8 : oldTop - box.top;
        if (Math.abs(delta) > 0.5)
          card.animate(
            [
              {
                opacity: oldTop === undefined ? 0 : 1,
                transform: `translateY(${Math.max(-40, Math.min(40, delta))}px)`,
              },
              { opacity: 1, transform: "translateY(0)" },
            ],
            {
              duration: 250,
              delay: oldTop === undefined ? Math.min(entered++, 5) * 40 : 0,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              fill: "backwards",
            },
          );
      }
      if (!list.querySelector("[data-thread]"))
        list.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
    }
    if (focusedSearch) {
      const input = panel.querySelector<HTMLInputElement>(
        'input[type="search"]',
      )!;
      input.focus();
      if (searchCaret !== null)
        input.setSelectionRange(searchCaret, searchCaret);
    }
  }

  function authorRow(comment: Comment) {
    const row = el("div", "row");
    row.append(
      avatar(comment.author),
      el("span", "author", comment.author.name),
      ...(comment.apiKeyName ? [el("span", "api-key-tag", comment.apiKeyName)] : []),
      el("small", "", age(comment.createdAt)),
    );
    row.title = comment.author.verified ? "Verified" : "Guest";
    return row;
  }
  function messageActions(
    comment: Comment,
    thread: Thread,
  ): Parameters<typeof actionMenu>[1] {
    if (
      api.user?.id !== comment.author.id ||
      comment.body === "[Comment deleted]"
    )
      return [];
    return [
      {
        label: "Edit",
        icon: "edit",
        onSelect: () => {
          editing = comment.id;
          editText = comment.body;
          renderDialog();
        },
      },
      {
        label: "Delete",
        icon: "trash",
        destructive: true,
        onSelect: () => {
          const noticeAnchor = captureNoticePosition(thread.anchor);
          notify("Delete this comment?", {
            label: "Delete",
            run: () => {
              const wasSelected = selected;
              if (thread.comments.length === 1) selected = null;
              run(() =>
                saveOptimistic(
                  changeThread(thread.id, (current) => {
                    const comments = current.comments.filter(
                      (item) => item.id !== optimistic.id(comment.id),
                    );
                    return comments.length ? { ...current, comments } : null;
                  }),
                  async (id) => {
                    await api.request(
                      `threads/${id(thread.id)}/comments/${id(comment.id)}`,
                      "DELETE",
                    );
                  },
                  () => {
                    if (!selected) selected = wasSelected;
                  },
                ),
              );
              notify("Comment deleted", undefined, noticeAnchor);
            },
          });
        },
      },
    ];
  }
  function renderMessage(comment: Comment, thread: Thread) {
    const item = el("article", "message");
    item.dataset.comment = comment.id;
    item.append(authorRow(comment));
    if (editing === comment.id) {
      const content = el("div", "message-content message-edit");
      const input = el("textarea", "message-editor");
      input.value = editText;
      input.rows = 1;
      input.maxLength = 4000;
      input.setAttribute("aria-label", "Edit comment");
      input.dataset.focusKey = "edit";
      // Grow with the text from one line, like the read-only body it replaces.
      const fit = () => {
        input.style.height = "auto";
        input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
      };
      input.addEventListener("input", () => {
        editText = input.value;
        fit();
      });
      requestAnimationFrame(() => input.isConnected && fit());
      const cancel = () => {
        editing = null;
        renderDialog();
      };
      const save = button(
        "Save changes",
        () => {
          const body = editText;
          editing = null;
          run(() =>
            saveOptimistic(
              changeThread(thread.id, (current) => ({
                ...current,
                comments: current.comments.map((item) =>
                  item.id === optimistic.id(comment.id)
                    ? { ...item, body, editedAt: Date.now() }
                    : item,
                ),
              })),
              async (id) => {
                await api.request(
                  `threads/${id(thread.id)}/comments/${id(comment.id)}`,
                  "PATCH",
                  { body },
                );
              },
              () => {
                if (!editing) {
                  editing = optimistic.id(comment.id);
                  editText = body;
                }
              },
            ),
          );
        },
        "primary",
      );
      save.disabled = pending;
      const mac = isMac();
      const withKeys = (node: HTMLButtonElement, label: string, key: string, modifier = false) => {
        node.replaceChildren(label, renderKbd({ key, ctrl: modifier && !mac, meta: modifier && mac } as Shortcut, mac));
        node.removeAttribute("title");
        return node;
      };
      input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        } else if (event.key === "Enter" && (mac ? event.metaKey : event.ctrlKey) && !save.disabled) {
          event.preventDefault();
          save.click();
        }
      });
      const actions = el("div", "edit-actions");
      actions.append(
        withKeys(button("Cancel", cancel, "secondary"), "Cancel", "Escape"),
        withKeys(save, "Save", "Enter", true),
      );
      content.append(input, actions);
      item.append(content);
      return item;
    }
    const content = el("div", "message-content");
    if (comment.image) {
      const slot = el("div", "comment-image");
      const image = comment.image;
      void loadSnapshotView().then(({ mountCommentImage }) => {
        if (!destroyed && slot.isConnected) mountCommentImage(slot, snapshotContext, image, thread.anchor);
      }, () => {});
      content.append(slot);
    }
    const design = designProposal.test(comment.body);
    const message = el("div", "message-text");
    appendRichComment(message, comment.body);
    if (design) {
      const show = ({ renderDesignComment }: typeof import("./design-comment.js")) =>
        renderDesignComment(message, comment.body, {
          key: comment.id,
          resolve: (selector) => onThreadPage(thread) ? designTarget(thread.anchor)(selector) : null,
          note: appendRichComment,
          sourceHref: sourceLink,
          design: options.design,
          tip: tipFor,
          // The element can grow under the dialog; place it again once the change settles.
          onSwitch: () => positionDialog(),
          // After never mixes with this reviewer's own Design mode previews.
          blocked: () => !onThreadPage(thread) ? "Proposed on another page"
            : designActive && shadow.querySelector<HTMLElement>(".design-inspector__compare")?.hidden === false ? "Send or reset your Design mode edits first" : undefined,
        });
      if (designModule) show(designModule);
      else void loadDesignComments().then(show);
    }
    content.append(message);
    if (comment.body !== "[Comment deleted]") {
      const reaction = button(
        "Add reaction",
        () => {
          closePicker?.(true);
          closePicker = reactionPicker(
            shadow,
            reaction,
            (emoji) =>
              reactTo(
                comment,
                thread,
                emoji,
                !(api.user && comment.reactions[emoji]?.includes(api.user.id)),
              ),
            Object.entries(comment.reactions).find(
              ([, users]) => api.user && users.includes(api.user.id),
            )?.[0],
            `palette:emoji:${options.project}:${api.user?.id ?? "guest"}`,
            options.emojiDataSource,
          );
        },
        "icon message-reaction",
        "smile",
      );
      const entries = Object.entries(comment.reactions).filter(
        ([, users]) => users.length > 0,
      );
      reaction.dataset.reactions = JSON.stringify(entries);
      if (entries.length) {
        reaction.replaceChildren();
        reaction.classList.add("has-reactions");
        const values = entries.map(([emoji, users]) => `${emoji}${users.length > 1 ? ` ${users.length}` : ""}`);
        for (const value of values) {
          const span = el("span", "reaction-value", value);
          // The label below carries the counts, so the visible chips aren't read twice.
          span.setAttribute("aria-hidden", "true");
          reaction.append(span);
        }
        reaction.setAttribute("aria-label", `Change reactions: ${values.join(", ")}`);
      }
      reaction.setAttribute("aria-haspopup", "menu");
      reaction.setAttribute("aria-expanded", "false");
      content.append(reaction);
    }
    item.append(content);
    const actions = el("div", "actions");
    if (
      api.user?.id === comment.author.id &&
      comment.body !== "[Comment deleted]"
    ) {
      const menu = actionMenu(
        "Message actions",
        messageActions(comment, thread),
      );
      if (thread.comments[0]?.id !== comment.id)
        item.firstElementChild?.append(menu);
    }
    if (comment.editedAt) actions.append(el("small", "", "Edited"));
    if (actions.childElementCount) item.append(actions);
    return item;
  }
  function reactTo(
    comment: Comment,
    thread: Thread,
    emoji: string,
    active: boolean,
  ) {
    if (!api.user && (!guests || !guestName.trim())) {
      openAccount();
      return;
    }
    run(async () => {
      if (!api.user) await api.guest(guestName);
      const user = api.user!;
      await saveOptimistic(
        changeThread(thread.id, (current) => ({
          ...current,
          comments: current.comments.map((item) => {
            if (item.id !== optimistic.id(comment.id)) return item;
            const reactions = Object.fromEntries(
              Object.entries(item.reactions).map(([key, users]) => [
                key,
                users.filter((id) => id !== user.id),
              ]),
            );
            if (active)
              reactions[emoji] = [...(reactions[emoji] ?? []), user.id];
            return { ...item, reactions };
          }),
        })),
        async (id) => {
          await api.request(
            `threads/${id(thread.id)}/comments/${id(comment.id)}/reactions`,
            "POST",
            { emoji, active },
          );
        },
      );
      if (active)
        recordEmoji(
          `palette:emoji:${options.project}:${user.id}`,
          emoji,
        );
    });
  }

  type SignedIn = { token: string; user: import("./types.js").Identity };
  function signInMessage(data: unknown): SignedIn | null {
    const message = data as {
      type?: unknown;
      token?: unknown;
      user?: import("./types.js").Identity;
    } | null;
    if (message?.type !== "branch-comments:auth") return null;
    const { token, user } = message;
    return typeof token === "string" &&
      user?.id &&
      user.name &&
      user.verified === true
      ? { token, user }
      : null;
  }
  // Remembers, for this tab, that a silent sign-in was tried, so a reviewer the
  // proxy has not signed in gets one hidden attempt, not one per reload.
  const silentSignInKey = `palette:${options.endpoint}:${options.project}:silent-sign-in`;
  function rememberSilentSignIn(tried: boolean) {
    try {
      if (tried) sessionStorage.setItem(silentSignInKey, "1");
      else sessionStorage.removeItem(silentSignInKey);
    } catch {
      /* Without storage each page load tries once. */
    }
  }
  // Behind a sign-in proxy the browser is often already signed in. A hidden
  // frame finishes the sign-in without a click; when the proxy needs the
  // reviewer (or refuses to be framed), no message comes and the button stays.
  async function silentSignIn() {
    try {
      if (sessionStorage.getItem(silentSignInKey)) return;
    } catch {
      /* Try once for this page load. */
    }
    rememberSilentSignIn(true);
    const client = api;
    const start = await client.request<{ url: string }>(
      "auth/google/start",
      "POST",
      {},
    );
    if (destroyed || client !== api || client.token) return;
    const url = new URL(start.url);
    url.searchParams.set("frame", "1");
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.src = url.href;
    const signedIn = await new Promise<SignedIn | null>((resolve) => {
      const finish = (result: SignedIn | null) => {
        removeEventListener("message", listen);
        abort.signal.removeEventListener("abort", cancel);
        clearTimeout(timer);
        frame.remove();
        resolve(result);
      };
      const cancel = () => finish(null);
      const listen = (event: MessageEvent) => {
        if (event.origin !== url.origin || event.source !== frame.contentWindow)
          return;
        const message = signInMessage(event.data);
        if (message) finish(message);
      };
      const timer = setTimeout(cancel, 10000);
      addEventListener("message", listen);
      abort.signal.addEventListener("abort", cancel);
      (document.body ?? document.documentElement).append(frame);
    });
    if (!signedIn || destroyed || client !== api || client.token) return;
    client.save(signedIn);
    rememberSilentSignIn(false);
    hydrateThreads();
    render();
    if (submitAfterIdentity) run(resumeSubmission);
    else run(refresh);
  }

  async function githubLogin(provider: "github" | "google" = "github") {
    const popup = window.open(
      "about:blank",
      "branch-comments-signin",
      "popup,width=600,height=720",
    );
    if (!popup) throw new Error("Allow popups to sign in.");
    try {
      const start = await api.request<{ url: string }>(
        `auth/${provider}/start`,
        "POST",
        {},
      );
      const authOrigin = new URL(start.url).origin;
      const listen = (event: MessageEvent) => {
        if (event.origin !== authOrigin || event.source !== popup) return;
        const signedIn = signInMessage(event.data);
        if (!signedIn) return;
        const { user } = signedIn;
        api.save(signedIn);
        hydrateThreads();
        profileDraft = null;
        removeEventListener("message", listen);
        clearTimeout(githubTimer);
        popup.close();
        account = !!options.onboarding;
        render();
        if (options.onboarding) return;
        if (submitAfterIdentity) run(resumeSubmission);
        else {
          run(refresh);
          notify(`Signed in as ${user.name}`);
        }
      };
      addEventListener("message", listen, { signal: abort.signal });
      githubTimer = setTimeout(() => {
        removeEventListener("message", listen);
      }, 600000);
      popup.location.href = start.url;
    } catch (reason) {
      popup.close();
      throw reason;
    }
  }
  let tagModule: typeof import("./tag-editor.js") | undefined;
  /** Tag chips load on demand, so the editor stays out of the initial bundle. */
  function tagSlot(
    tags: readonly string[],
    onAdd: (tag: string) => void,
    onRemove: (tag: string) => void,
    trigger?: HTMLButtonElement,
  ) {
    const slot = el("div", "tag-slot");
    slot.hidden = !!trigger && !tags.length;
    const show = ({ tagEditor }: typeof import("./tag-editor.js")) =>
      tagEditor(slot, {
        tags,
        suggestions: [...new Set(threads.flatMap((item) => item.tags ?? []))].sort(),
        onAdd,
        onRemove,
        trigger,
      });
    // Render synchronously once loaded, so redraws keep the dialog's height.
    if (tagModule) show(tagModule);
    else {
      let open = false;
      if (trigger) trigger.onclick = () => { open = true; };
      void import("./tag-editor.js").then((module) => {
        tagModule = module;
        show(module);
        if (open && trigger?.isConnected) trigger.click();
        positionDialog();
      });
    }
    return slot;
  }
  /** Save a tag change without re-rendering the open dialog, so typing continues. */
  function saveTag(thread: Thread, change: { tag: string } | { untag: string }) {
    if (!api.user) {
      // Tag changes need a reviewer identity, like posting; the chips reset when the dialog redraws.
      openAccount();
      return;
    }
    run(async () => {
      const { tags } = await api.request<{ tags: string[] }>(
        `threads/${optimistic.id(thread.id)}`,
        "PATCH",
        change,
      );
      threads = threads.map((item) =>
        item.id === thread.id ? { ...item, tags } : item,
      );
      renderList();
    });
  }
  function composer(thread: Thread | null) {
    const form = el(
      "form",
      `composer ${thread ? "reply-composer" : "new-comment-composer"}`,
    );
    const input = el("textarea");
    const proposal = thread ? "" : draftProposal;
    input.placeholder = thread ? "Reply…" : proposal ? "Add a note…" : "Add a comment…";
    input.rows = 1;
    input.maxLength = 4000;
    // With a Design mode proposal attached, the note is optional.
    input.required = !!thread || !draftProposal;
    input.value = thread ? (replies.get(thread.id) ?? "") : draftText;
    input.setAttribute("aria-label", thread ? "Reply" : "Comment");
    input.dataset.focusKey = "body";
    if (thread) {
      const selection = replySelections.get(thread.id);
      if (selection) input.setSelectionRange(...selection);
      const rememberSelection = () => replySelections.set(thread.id,
        [input.selectionStart, input.selectionEnd, input.selectionDirection]);
      input.addEventListener("select", rememberSelection);
      input.addEventListener("keyup", rememberSelection);
      input.addEventListener("pointerup", rememberSelection);
    }
    const resizeInput = () => {
      input.style.height = "auto";
      // Cap at whole lines (about 128px), so a long draft never shows a line sliced in half.
      const style = getComputedStyle(input);
      const line = parseFloat(style.lineHeight) || 22;
      const edge = input.offsetHeight - input.clientHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const cap = 128 - ((128 - edge) % line);
      input.style.height = `${Math.min(cap, Math.max(thread ? 34 : 28, input.scrollHeight))}px`;
      input.style.overflowY = input.scrollHeight > cap ? "auto" : "hidden";
      positionDialog();
    };
    input.addEventListener("input", resizeInput);
    input.addEventListener("input", () => {
      if (thread) replies.set(thread.id, input.value);
      else draftText = input.value;
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    const send = button(
      thread ? "Send reply" : "Post comment",
      () => {},
      "send",
      "arrow",
    );
    send.type = "submit";
    send.disabled = pending;

    if (thread) {
      // The writer's avatar fills the avatar column, so the reply text starts
      // where message bodies do.
      if (api.user) form.append(avatar(api.user));
      form.append(input, send);
    }
    else {
      const body = el("div", "draft-body");
      if (api.user) body.append(avatar(api.user));
      body.append(input, send);
      if (tagsEnabled)
        body.append(
          tagSlot(
            draftTags,
            (tag) => (draftTags = [...draftTags, tag]),
            (tag) => (draftTags = draftTags.filter((item) => item !== tag)),
          ),
        );
      form.append(body);
    }
    // A proposal can be posted on its own; the note is optional.
    input.addEventListener("input", () => {
      send.disabled = pending || (!thread && !!draft && loadingDraftImages.has(draft)) ||
        (!input.value.trim() && !proposal);
    });
    send.disabled ||= (!thread && !!draft && loadingDraftImages.has(draft)) || (!input.value.trim() && !proposal);
    input.addEventListener("palette-sync-reply", () => {
      if (!thread || !input.isConnected || (shadow.activeElement === input && replies.has(thread.id))) return;
      input.value = replies.get(thread.id) ?? "";
      const selection = replySelections.get(thread.id);
      if (selection) input.setSelectionRange(...selection);
      send.disabled = pending || !input.value.trim();
      if (!input.closest<HTMLElement>(".sidebar-replies")?.hidden) resizeInput();
    });
    const footer = el("div", "draft-footer");
    if (!thread && draft && sharing()) {
      const anchor = draft;
      footer.append(shareToggle(options.share!.label, draftSharing.get(anchor) ?? api.shareComments,
        "draft-share", (share) => draftSharing.set(anchor, share)));
    }
    if (!thread && draft && canAttachImage()) {
      const anchor = draft;
      const file = el("input");
      file.type = "file";
      file.accept = "image/png,image/jpeg,image/webp";
      file.hidden = true;
      const attach = button(draftImages.has(anchor) && !droppedSnapshots.has(anchor) ? "Replace image" : "Attach image",
        () => file.click(), "secondary draft-image");
      attach.disabled = pending || loadingDraftImages.has(anchor);
      file.addEventListener("change", () => {
        const image = file.files?.[0];
        const limit = snapshotLimits?.maxImageBytes;
        if (!image || !limit) return;
        loadingDraftImages.add(anchor);
        attach.disabled = true;
        send.disabled = true;
        void import("./snapshot.js").then(({ imageAttachment }) => imageAttachment(image, limit)).then((shot) => {
          loadingDraftImages.delete(anchor);
          if (draft !== anchor || destroyed) return;
          droppedSnapshots.delete(anchor);
          draftImages.set(anchor, Promise.resolve(shot));
          renderDialog();
        }, (reason: unknown) => {
          loadingDraftImages.delete(anchor);
          if (draft !== anchor || destroyed) return;
          attach.disabled = false;
          send.disabled = pending || (!input.value.trim() && !proposal);
          notify(reason instanceof Error ? reason.message : "The image could not be attached.");
        });
      });
      footer.prepend(attach);
      form.append(file);
    }
    if (footer.childElementCount) form.append(footer);
    // Start the target's snapshot while the reviewer writes; the chunk shows it once captured.
    const shot = !thread && draft && !droppedSnapshots.has(draft) && snapshot(draft);
    if (shot) form.append(snapshotSlot(3, { anchor: draft!, page: "", id: "" }, shot));
    if (proposal) {
      const card = el("div", "draft-proposal");
      card.textContent = proposal;
      const target = draft ? designTarget(draft) : () => null;
      void loadDesignComments().then(({ renderDraftProposal }) => {
        if (!card.isConnected || draftProposal !== proposal) return;
        const anchor = draft;
        return Promise.resolve(renderDraftProposal(card, proposal, target, {
          design: options.design,
          sourceHref: sourceLink,
          tip: tipFor,
          onUpdate(body) { if (draft === anchor && draftProposal) draftProposal = body; },
        })).then(positionDialog);
      });
      form.prepend(card);
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (send.disabled || (!input.value.trim() && !proposal)) return;
      if (!api.user) {
        submitAfterIdentity = () => postMessage(thread);
        openAccount();
        return;
      }
      run(() => postMessage(thread));
    });
    requestAnimationFrame(() => {
      if (input.isConnected) resizeInput();
    });
    return form;
  }
  async function postMessage(thread: Thread | null) {
    if (options.onboarding)
      throw new Error("Open your connected website to leave a comment.");
    if (!api.user) throw new Error("Enter your name to leave a comment.");
    const now = Date.now();
    const comment: Comment = {
      id: `pending-${crypto.randomUUID()}`,
      body: thread
        ? (replies.get(thread.id) ?? "")
        : [draftText.trim(), draftProposal].filter(Boolean).join("\n\n"),
      author: { ...api.user },
      createdAt: now,
      editedAt: null,
      reactions: {},
    };
    if (!comment.body.trim()) return;
    if (thread) {
      replies.delete(thread.id);
      await saveOptimistic(
        changeThread(thread.id, (current) => ({
          ...current,
          updatedAt: now,
          comments: [...current.comments, comment],
        })),
        async (id) => {
          const result = await api.request<{ id: string }>(
            `threads/${id(thread.id)}/comments`,
            "POST",
            { body: comment.body },
          );
          const saved =
            result.id ??
            (await api.list())
              .find((item) => item.id === id(thread.id))
              ?.comments.filter(
                (item) =>
                  item.author.id === comment.author.id &&
                  item.body === comment.body,
              )
              .at(-1)?.id;
          return saved ? { [comment.id]: saved } : {};
        },
        () => {
          const id = optimistic.id(thread.id);
          if (threads.some((item) => item.id === id))
            replies.set(
              id,
              [comment.body, replies.get(id)].filter(Boolean).join("\n"),
            );
          else if (draft === thread.anchor)
            draftText = [draftText, comment.body].filter(Boolean).join("\n");
          else
            recoveredDrafts.push({ anchor: thread.anchor, text: comment.body });
        },
      );
    } else if (draft) {
      const anchor = draft;
      const tags = draftTags;
      const note = draftText;
      const proposal = draftProposal;
      const share = sharing() ? draftSharing.get(anchor) ?? api.shareComments : undefined;
      // Persistent layout, e.g. an app sidebar, carries its comments to every page.
      const target = resolveAnchor(anchor);
      const scope = target && inPersistentRegion(target, options) ? "all" as const : undefined;
      const client = api;
      const item: Thread = {
        id: `pending-${crypto.randomUUID()}`,
        page: page(),
        anchor,
        tags,
        ...(scope && { scope }),
        resolved: false,
        resolvedBy: null,
        createdAt: now,
        updatedAt: now,
        comments: [comment],
      };
      selected = item.id;
      sheetFromList = false;
      draft = null;
      draftText = draftProposal = "";
      draftTags = [];
      await saveOptimistic(
        (items) => [...items, item],
        async () => {
          const capture = !droppedSnapshots.has(anchor) && snapshot(anchor);
          const result = await api.request<{ id: string; commentId?: string }>(
            "threads",
            "POST",
            { page: item.page, anchor, snapshotIntent: snapshotLimits?.readiness ? !!capture : undefined, body: comment.body, ...(tags.length ? { tags } : {}), ...(scope && { scope }), ...(share === undefined ? {} : { share }) },
          );
          // Snapshots follow the saved thread and never hold up or fail the post.
          if (capture)
            void snapshot(anchor, async (kind, body) => {
              try {
                await client.request(`threads/${result.id}/snapshot?kind=${kind}`, "POST", body, body.type);
              } catch (error) {
                if (kind === "image" && draftImages.has(anchor))
                  notify("Comment posted. The image could not be uploaded.");
                throw error;
              }
            });
          // The initial message ID is returned so queued edits target the persisted comment.
          const saved =
            result.commentId ??
            (await api.list()).find((item) => item.id === result.id)
              ?.comments[0]?.id;
          return {
            [item.id]: result.id,
            ...(saved ? { [comment.id]: saved } : {}),
          };
        },
        () => {
          if (!draft) {
            selected = null;
            draft = anchor;
            draftText = note;
            draftProposal = proposal;
            draftTags = tags;
          } else recoveredDrafts.push({ anchor, text: comment.body });
        },
      );
      // Auth and composing pause capture, but do not end an explicitly chosen mode.
      // A later Browse/Escape or another selection wins over this pending post.
      if (
        commentMode &&
        !draft &&
        !account &&
        selected === optimistic.id(item.id)
      ) {
        // In Frame the new thread stays open in the sidebar, ready for the next click.
        if (!inFrame()) {
          selected = null;
          if (expanded) toggleExpanded(false);
        }
        mode = true;
        render();
      }
    }
  }

  async function resumeSubmission() {
    const submit = submitAfterIdentity;
    submitAfterIdentity = null;
    if (submit) await submit();
  }
  const reactionSwaps = new Map<
    string | undefined,
    { from: HTMLElement; to: string | undefined; started: number }
  >();
  function renderDialog() {
    if (tokenApi && (tokenApi !== api || !tokensAllowed())) closeTokens();
    // Undo Before/After previews from comments that are no longer on screen.
    void designComments?.then(({ resetDesignPreviews }) =>
      resetDesignPreviews(
        new Set([
          ...(account
            ? []
            : (threads.find((item) => item.id === selected && onThreadPage(item))?.comments.map((item) => item.id) ?? [])),
          ...(pinPreview.hidden ? [] : [hoverPreviewKey]),
          ...(draft ? ["draft"] : []),
        ]),
      ),
    );
    let disposePreviousAccentPicker = disposeAccentPicker;
    disposeAccentPicker = undefined;
    closePicker?.(true);
    closePicker = undefined;
    const active = shadow.activeElement as
      | HTMLInputElement
      | HTMLTextAreaElement
      | null;
    const focusKey = active?.dataset.focusKey;
    const caret = focusKey ? active?.selectionStart : null;
    const visibleFocus = !!active?.matches(":focus-visible");
    const scroll = dialogs.querySelector(".messages")?.scrollTop ?? 0;
    const accountScroll =
      dialogs.querySelector(".account-dialog")?.scrollTop ?? 0;
    const nextKey = account ? "account" : draft ? "draft" : selected;
    const previousDialog = dialogs.firstElementChild as HTMLElement | null;
    const panel = threadPanel();
    const wasDocked = dialogs.classList.contains("thread-pane");
    const changing = dialogKey !== nextKey;
    if (changing) attachedKey = null;
    const previousReactions = new Map(
      [
        ...(previousDialog?.querySelectorAll<HTMLElement>("[data-comment]") ??
          []),
      ].map((item) => [
        item.dataset.comment,
        item.querySelector<HTMLElement>(".message-reaction"),
      ]),
    );
    if (
      previousDialog &&
      changing &&
      !reducedMotion() &&
      !(wasDocked && (panel || !dialogs.isConnected))
    ) {
      // The outgoing card fades in place; the account sheet takes its backdrop
      // along, and a thread in the sidebar slides back off its list.
      const current = getComputedStyle(previousDialog);
      const from = { opacity: current.opacity, transform: current.transform };
      previousDialog.getAnimations().forEach((animation) => animation.cancel());
      const timing = {
        duration: 150,
        easing: "cubic-bezier(.22,1,.36,1)",
        fill: "forwards",
      } as const;
      const leaving =
        dialogKey === "account"
          ? el("div", "account-layer")
          : wasDocked
            ? el("div", "thread-pane")
            : previousDialog;
      if (leaving !== previousDialog) leaving.append(previousDialog);
      previousDialog.animate(
        [
          { transform: from.transform },
          { transform: wasDocked ? "translateX(24px)" : "translateY(4px) scale(.99)" },
        ],
        timing,
      );
      const exit = leaving.animate([{ opacity: from.opacity }, { opacity: 0 }], timing);
      leaving.inert = true;
      leaving.setAttribute("aria-hidden", "true");
      previousDialog.style.pointerEvents = "none";
      (wasDocked
        ? dialogs.parentElement!
        : leaving !== previousDialog && edgeSidebar
          ? sidebar
          : shadow
      ).append(leaving);
      exitingDialogs.set(leaving, disposePreviousAccentPicker);
      disposePreviousAccentPicker = undefined;
      void exit.finished
        .catch(() => {})
        .finally(() => {
          leaving.remove();
          exitingDialogs.get(leaving)?.();
          exitingDialogs.delete(leaving);
        });
    }
    disposePreviousAccentPicker?.();
    dialogs.replaceChildren();
    placeDialogs(panel);
    // The list steps aside for a thread and returns from it.
    const list = sidebar.querySelector<HTMLElement>(".panel");
    if (list && wasDocked !== !!panel) {
      if (!reducedMotion())
        for (const node of list.querySelectorAll<HTMLElement>(":scope > :not(.thread-pane)")) {
          const frames = [
            { visibility: "visible", opacity: 1, transform: "none" },
            { visibility: "visible", opacity: 0, transform: "translateX(-24px)" },
          ];
          node.animate(panel ? frames : frames.reverse(), {
            duration: 250,
            easing: "cubic-bezier(.22,1,.36,1)",
          });
        }
      // Keep keyboard focus in the sidebar across the swap, unless a new
      // comment's composer is taking it.
      const card = `[data-thread="${CSS.escape(dialogKey ?? "")}"] .thread-card`;
      if (panel ? focusBack : !draft && visibleFocus && (list.contains(active!) || !active!.isConnected))
        queueMicrotask(() =>
          (panel ? dialogs : list).querySelector<HTMLElement>(panel ? ".thread-back" : card)?.focus({ preventScroll: true }),
        );
      focusBack = false;
    }
    dialogKey = nextKey;
    dialogs.classList.toggle("account-layer", account);
    if (!draft && !selected && !account) {
      positionNotice();
      return;
    }
    const dialog = el("section", account ? "dialog account-dialog" : "dialog");
    if (account) dialog.setAttribute("aria-modal", "false");
    // Marked on the sheet itself, so its layout holds while it fades out after the host's class goes.
    else dialog.toggleAttribute("data-sheet", host.classList.contains("mobile-sheet"));
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute(
      "aria-label",
      account ? "Reviewer account" : draft ? "New comment" : "Comment thread",
    );
    const head = el("div", "dialog-head row between");

    const controls = el("div", "row");
    const thread = threads.find((t) => t.id === selected) ?? null;
    let tagAction: HTMLButtonElement | undefined;
    if (thread && !account) {
      const copy = (label: string, value: () => string) => ({
        label,
        icon: (label === "Copy link"
          ? "link"
          : label === "Copy selector"
            ? "code"
            : "comment") as keyof typeof icons,
        onSelect: () =>
          run(async () => {
            await navigator.clipboard.writeText(value());
            notify("Copied");
          }),
      });
      const source = thread.anchor.source;
      const sourceHref = source ? sourceLink(source) : "";
      const more = actionMenu("Comment actions", [
        ...messageActions(thread.comments[0], thread),
        ...(canMovePin(thread) ? [{
          label: "Move pin",
          icon: "pointer" as const,
          onSelect: () => { void beginPinMove(thread); },
        }] : []),
        ...(canScope(thread) ? [{
          label: everyPage(thread) ? `Only on ${thread.page === page() ? "this" : "its own"} page` : "Show on all pages",
          icon: "expand" as const,
          onSelect: () => setScope(thread),
        }] : []),
        ...(thread.snapshot && api.user && (api.user.verified || (snapshotLimits?.guests && thread.comments[0]?.author.id === api.user.id)) ? [{
          label: "Remove snapshot",
          icon: "trash" as const,
          destructive: true,
          onSelect: () => void loadSnapshotView().then((module) => module.confirmRemove(thread, snapshotContext)),
        }] : []),
        ...(designEnabled ? [{
          label: "Open in Design",
          icon: "design" as const,
          onSelect: () => { void openThreadInDesign(thread); },
        }] : []),
        ...(sourceHref && /^(https?:|vscode:|cursor:)/.test(sourceHref)
          ? [
              {
                label: "Open source",
                icon: "code" as const,
                onSelect: () =>
                  window.open(sourceHref, "_blank", "noopener,noreferrer"),
              },
            ]
          : []),
        copy("Copy link", () => {
          // A host may group comments by a workspace-independent path.
          const current = pageFrame()?.contentWindow?.location ?? location;
          const url = new URL(thread.page === page() ? current.pathname : thread.page, location.origin);
          url.searchParams.set("comment", thread.id);
          return url.href;
        }),
        copy("Copy feedback", () =>
          [
            `Repository: ${options.repo}`,
            `Branch: ${options.branch}`,
            `Page: ${new URL(thread.page, location.origin).href}`,
            `Target: ${thread.anchor.selector || "Page position"}`,
            ...(thread.anchor.source
              ? [`Source: ${thread.anchor.source}`]
              : []),
            ...(thread.anchor.text
              ? [`Element text: ${thread.anchor.text}`]
              : []),
            "",
            ...thread.comments.map(
              (comment) => `${comment.author.name}: ${comment.body}`,
            ),
          ].join("\n"),
        ),
        copy("Copy selector", () => thread.anchor.selector),
      ]);
      controls.append(more);
      if (tagsEnabled) {
        tagAction = button(
          thread.tags?.length ? "Manage tags" : "Add tag",
          () => {},
          "icon thread-tag-action",
          "tag",
        );
        controls.append(tagAction);
      }
      const resolve = button(
        thread.resolved ? "Reopen comment" : "Resolve comment",
        () => toggleResolved(thread, captureNoticePosition(thread.anchor)),
        "icon",
        "check",
      );
      resolve.disabled = !canResolve();
      controls.append(resolve);
    }
    controls.append(
      panel
        ? button(
            "Close sidebar",
            () => {
              dismiss();
              toggleExpanded(false);
            },
            "icon",
            "close",
          )
        : button(account ? "Close account" : "Close comment", dismiss, "icon", "close"),
    );
    if (panel) {
      head.append(
        button("Back to comments", dismiss, "icon thread-back", "chevron"),
        summary(el("strong", "thread-title"), thread?.comments[0]?.body ?? ""),
      );
    }
    head.append(controls);
    if (thread || account || panel) dialog.append(head);
    else
      dialog.append(
        button("Close comment", dismiss, "draft-close icon", "close"),
      );

    if (tokenApi) dialog.append(tokensPanel());
    else if (account) {
      const content = el("form", "account");
      if (api.user) {
        profileDraft ??= {
          name: api.user.name,
          avatarUrl: api.user.avatarUrl ?? "",
          accentColor: api.user.accentColor ?? DEFAULT_ACCENT,
        };
        const profile = profileDraft;
        const portrait = avatar({ ...api.user, ...profile });
        const summary = el("div", "account-summary");
        const status = el("span", "account-status");
        if (api.user.verified) {
          status.append(document.createTextNode("Connected with "));
          if (api.user.id.startsWith("google:")) status.append(googleLogo());
          status.append(
            document.createTextNode(
              api.user.id.startsWith("google:") ? "Google" : "GitHub",
            ),
          );
        } else status.textContent = "Guest account";
        const photoButton = button(
          "Update profile photo",
          () => upload.click(),
          "account-avatar-button",
        );
        photoButton.replaceChildren(portrait);
        summary.append(photoButton, el("h2", "", "Your profile"), status);
        content.append(summary);
        const nameField = el("label", "account-name-label", "Display name");
        const nameInput = el("input");
        nameInput.value = profile.name;
        nameInput.name = "name";
        nameInput.autocomplete = "name";
        nameInput.required = true;
        nameInput.maxLength = 60;
        nameInput.dataset.focusKey = "profile-name";
        nameInput.addEventListener("input", () => {
          profile.name = nameInput.value;
          queueProfileSave(profile);
        });
        nameInput.addEventListener("blur", () => {
          queueProfileSave(profile, true);
        });
        nameField.append(nameInput);
        const upload = el("input");
        upload.type = "file";
        upload.accept = "image/png,image/jpeg,image/webp";
        upload.hidden = true;
        upload.setAttribute("aria-label", "Choose profile photo");
        upload.addEventListener("change", () =>
          run(async () => {
            const file = upload.files?.[0];
            if (!file) return;
            if (file.size > 10 * 1024 * 1024)
              throw new Error("Choose a photo under 10 MB.");
            const bitmap = await createImageBitmap(file);
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 128;
            const ctx = canvas.getContext("2d")!;
            const size = Math.min(bitmap.width, bitmap.height);
            ctx.drawImage(
              bitmap,
              (bitmap.width - size) / 2,
              (bitmap.height - size) / 2,
              size,
              size,
              0,
              0,
              128,
              128,
            );
            bitmap.close();
            let quality = 0.8;
            do {
              profile.avatarUrl = canvas.toDataURL("image/jpeg", quality);
              quality -= 0.15;
            } while (profile.avatarUrl.length > 12000 && quality > 0.1);
            if (profile.avatarUrl.length > 12000)
              throw new Error("Choose a smaller photo.");
            queueProfileSave(profile, true);
            renderDialog();
          }),
        );
        summary.append(upload);
        const colors = accentPicker(profile.accentColor, (color) => {
          profile.accentColor = color;
          applyAccent(portrait, color);
          queueProfileSave(profile);
        });
        disposeAccentPicker = colors.destroy;
        content.append(nameField, colors.element);
        if (options.onboarding) {
          const onboarding = options.onboarding;
          content.append(
            later(
              el("section", "onboarding-panel"),
              import("./onboarding.js").then(({ onboardingPanel }) =>
                onboardingPanel(api, onboarding),
              ),
            ),
          );
        } else {
          content.append(sidebarSetting());
          if (localSite) content.append(channelSetting());
          if (sharing()) content.append(shareSetting());
          content.append(usagePanel());
        }
        if (
          api.user?.verified &&
          !options.onboarding?.code &&
          !options.onboarding?.claimKey &&
          !options.onboarding?.invite
        ) {
          const settings = el("div");
          content.append(settings);
          void import("./onboarding.js").then(({ projectManagement }) => {
            if (settings.isConnected)
              settings.replaceWith(
                projectManagement(
                  api,
                  options.onboarding?.workspace,
                  (deleted) => {
                    if (deleted) {
                      selected = null;
                      optimistic.replace([], optimistic.revision);
                      content.querySelector(".account-usage")?.remove();
                    } else {
                      const path = options.onboarding?.workspace
                        ? `usage?workspace=${encodeURIComponent(options.onboarding.workspace)}`
                        : "usage";
                      content
                        .querySelector(".account-usage")
                        ?.replaceWith(usagePanel(path));
                      void refresh().catch(() => {});
                    }
                  },
                ),
              );
          });
        }
        content.addEventListener("submit", (event) => {
          event.preventDefault();
          queueProfileSave(profile, true);
        });
        const sessionActions = el("div", "account-session");
        sessionActions.append(
          button(
            "Sign out",
            () =>
              run(async () => {
                if (optimistic.busy || pending) {
                  notify("Wait for your changes to save.");
                  return;
                }
                clearTimeout(profileSaveTimer);
                queuedProfile = null;
                // Signing out keeps this tab signed out rather than signing in
                // again silently.
                rememberSilentSignIn(true);
                const signingOut = api.logout();
                hydrateThreads();
                profileDraft = null;
                confirmedProfile = null;
                render();
                try {
                  await signingOut;
                } finally {
                  hydrateThreads();
                  run(refresh);
                  render();
                }
              }),
            "secondary",
          ),
        );
        if (tokensAllowed()) {
          const entry = button("API tokens", openTokens, "account-sites-summary account-tokens-entry");
          entry.removeAttribute("title");
          entry.replaceChildren(el("span", "", "API tokens"), icon("chevron"));
          entry.dataset.focusKey = "account-tokens";
          const box = el("div", "account-sites");
          box.append(entry);
          content.append(box);
        }
        content.append(sessionActions);
        if (!api.user.verified && google) content.append(googleSignIn());
        if (!api.user.verified && github)
          content.append(
            button(
              "Sign in with GitHub",
              () => run(() => githubLogin()),
              "primary",
            ),
          );
      } else {
        content.append(
          el("h2", "", options.onboarding ? "Set up inline feedback" : "Leave comments"),
        );
        if (options.onboarding?.inProject) {
          content.append(
            el(
              "p",
              "",
              "Add the sites where you want to leave feedback. One site per line.",
            ),
          );
          const sitesLabel = el(
            "label",
            "account-name-label",
            "Production and preview sites",
          );
          const sitesInput = el("textarea");
          sitesInput.rows = 2;
          sitesInput.placeholder = "https://your-site.com";
          sitesInput.value = setupSiteDraft;
          sitesInput.dataset.focusKey = "setup-sites";
          sitesInput.addEventListener("input", () => {
            setupSiteDraft = sitesInput.value;
          });
          sitesLabel.append(sitesInput);
          content.append(sitesLabel);
          const connect = button(
            "Connect",
            () =>
              run(async () => {
                if (connectingProject) return;
                connectingProject = true;
                connect.disabled = true;
                try {
                  const result = await connectProject(
                    options,
                    abort.signal,
                    setupSites(setupSiteDraft, location.origin),
                  );
                  if (destroyed) return;
                  rememberProject(options, result);
                  options = {
                    ...options,
                    project: result.project,
                    repo: result.repo,
                    onboarding: undefined,
                  };
                  api = new CommentsApi(options);
                  api.save(result);
                  account = false;
                  profileDraft = null;
                  dialogKey = null;
                  await loadProject();
                  render();
                  notify(
                    "Inline feedback is connected. Select an element to comment.",
                  );
                } finally {
                  connectingProject = false;
                  if (!destroyed) render();
                }
              }),
            "primary",
          );
          connect.disabled = connectingProject;
          content.append(connect);
        }
        if (guests) {
          const label = el("label", "account-name-label", "Your name");
          const name = el("input");
          name.name = "name";
          name.autocomplete = "name";
          name.placeholder = "Your name";
          name.required = true;
          name.maxLength = 60;
          name.value = guestName;
          name.dataset.focusKey = "account-name";
          name.addEventListener("input", () => (guestName = name.value));
          label.append(name);
          content.append(label);
          const save = button("Continue", () => {}, "primary");
          save.type = "submit";
          save.disabled = pending;
          if (pending) save.setAttribute("aria-busy", "true");
          content.append(save);
        }
        if (guests && (google || github))
          content.append(el("div", "account-divider", "or"));
        if (google) content.append(googleSignIn());
        if (github)
          content.append(
            button(
              "Continue with GitHub",
              () => run(() => githubLogin()),
              "secondary",
            ),
          );
        content.addEventListener("submit", (event) => {
          event.preventDefault();
          run(async () => {
            await mutate(async () => {
              await api.guest(guestName);
              account = false;
            });
            await resumeSubmission();
          });
        });
      }
      dialog.append(content);
    } else if (draft) dialog.append(composer(null));
    else if (thread) {
      if (!onThreadPage(thread)) {
        const status = el("div", "notice thread-navigation");
        status.setAttribute("role", "status");
        status.append(el("p", "", threadRequest?.id === thread.id && threadRequest.rejected
          ? "Navigation could not be completed. The conversation is still available."
          : threadRequest?.pending
            ? "Opening this comment’s page…"
            : "The app is on a different page. The conversation is still available."));
        const destination = el("a", "thread-destination", "Open destination");
        destination.dataset.focusKey = "thread-destination";
        destination.href = new URL(thread.page, location.origin).href;
        destination.title = destination.href;
        destination.setAttribute("aria-label", `Open destination: ${destination.href}`);
        destination.setAttribute("aria-disabled", String(!!threadRequest?.pending));
        destination.addEventListener("click", (event) => {
          event.preventDefault();
          if (!threadRequest?.pending) selectThread(thread);
        });
        status.append(destination);
        if (thread.snapshot) status.append(snapshotSlot(2, thread));
        dialog.append(status);
      } else if (!resolveAnchor(thread.anchor)) {
        // The chunk adds the route it was left on (opening it again) and how it looked.
        const status = el("div", "notice thread-navigation thread-anchor-status");
        status.setAttribute("role", "status");
        status.append(el("p", "", "Element not found on this page. The conversation is still available."), snapshotSlot(4, thread));
        dialog.append(status);
      }
      const messages = el("div", "messages");
      for (const comment of thread.comments)
        messages.append(renderMessage(comment, thread));
      dialog.append(messages);
      const fade = () =>
        (messages.dataset.fade = `${messages.scrollTop > 2 ? "top" : ""} ${messages.scrollTop + messages.clientHeight < messages.scrollHeight - 2 ? "bottom" : ""}`);
      messages.addEventListener("scroll", fade, { passive: true });
      requestAnimationFrame(fade);
      if (thread.snapshot)
        messages.querySelector(".message .message-text")?.after(snapshotSlot(1, thread));
      if (tagsEnabled) {
        const slot = tagSlot(
          thread.tags ?? [],
          (tag) => saveTag(thread, { tag }),
          (tag) => saveTag(thread, { untag: tag }),
          tagAction,
        );
        slot.classList.add("thread-tags");
        const first = messages.querySelector(".message");
        const body = first?.querySelector(".message-text, .edit-actions");
        if (body) body.after(slot);
        else first?.append(slot);
      }
      dialog.append(composer(thread));
    } else
      dialog.append(el("div", "empty", "This comment is no longer available."));
    dialogs.append(dialog);
    if (
      account &&
      changing &&
      !reducedMotion()
    ) {
      dialogs.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 250,
        easing: "ease-out",
      });
      dialog.animate(
        [
          { opacity: 0, transform: "translateY(8px) scale(.97)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" },
      );
    }
    if (!account && !panel) {
      const dragHandle = el("div", "comment-drag-handle");
      dragHandle.setAttribute("aria-hidden", "true");
      dialog.prepend(dragHandle);
      floatingDrag(
        dialog,
        dragHandle,
        (p) => {
          if (dialogKey) cardPlacements.set(dialogKey, p);
          positionDialog();
        },
        abort.signal,
        () => cardFollow.stop(),
        undefined,
        () => !compactSidebar,
      );
      // A phone sheet follows the finger down and closes past 80px or a quick flick.
      dragHandle.onpointerdown = (down) => {
        if (!compactSidebar) return;
        dragHandle.setPointerCapture(down.pointerId);
        let dy = 0;
        // Recent samples give the release speed of a flick (px per ms over the last 80ms).
        const trail = [[down.timeStamp, down.clientY]];
        dragHandle.onpointermove = (event) => {
          trail.push([event.timeStamp, event.clientY]);
          dy = Math.max(0, event.clientY - down.clientY);
          dialog.style.transform = `translateY(${dy}px)`;
        };
        dragHandle.onpointerup = dragHandle.onpointercancel = (event) => {
          dragHandle.onpointermove = null;
          const i = trail.findIndex(([time]) => event.timeStamp - time < 80);
          const [t0, y0] = trail[i < 0 ? trail.length - 1 : Math.max(0, i - 1)];
          const speed = (event.clientY - y0) / Math.max(1, event.timeStamp - t0);
          const close = event.type == "pointerup" && (dy > 80 || speed > 0.5);
          dialog.style.transform = close ? "translateY(100%)" : "";
          const settle = reducedMotion() ? 0 : dialog.animate([{ transform: `translateY(${dy}px)` }, {}], { duration: close ? 200 : 240, easing: "cubic-bezier(.22,1,.36,1)" });
          // The swiped-away sheet leaves as it is, without the card's fade-out.
          const done = () => (dismiss(), dialog.remove(), (live.textContent = "Thread closed"));
          if (close) settle ? (settle.onfinish = done) : done();
        };
      };
    }
    positionDialog();
    if (panel) {
      if (changing) {
        outlineHover = false;
        showOutline(true, 1200);
      }
      const hover = (on: boolean) => {
        outlineHover = on;
        showOutline(on);
      };
      for (const part of [head, dialog.querySelector(".messages")]) {
        // Movement, not a card appearing under a resting pointer, brings it back.
        part?.addEventListener("pointermove", () => outlineHover || hover(true));
        part?.addEventListener("pointerleave", () => hover(false));
        part?.addEventListener("focusin", (event) => {
          if ((event.target as Element).matches(":focus-visible")) hover(true);
        });
        part?.addEventListener("focusout", () => hover(false));
      }
      dialog.addEventListener("click", () => showOutline(false, 600));
      // The outline shows the target here; its selector tooltip would cover the card.
      dialog.addEventListener("pointerover", (event) =>
        (event.target as Element).closest(".design-card-target")?.removeAttribute("title"),
      );
    }
    if (!account && !reducedMotion()) {
      if (panel) {
        if (changing)
          dialog.animate(
            [
              { opacity: 0, transform: wasDocked ? "none" : "translateX(24px)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: 250, easing: "cubic-bezier(.22,1,.36,1)" },
          );
      } else if (changing || openingPreview) {
        // Grows from its pin's corner; on a phone the sheet rises straight away.
        dialog.animate(
          [
            compactSidebar ? { transform: "translateY(100%)" } : { opacity: 0, transform: "scale(.96)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: compactSidebar ? 260 : 180, fill: "backwards", easing: "cubic-bezier(.22,1,.36,1)" },
        );
      }
      for (const item of dialog.querySelectorAll<HTMLElement>(
        "[data-comment]",
      )) {
        const reaction = item.querySelector<HTMLElement>(".message-reaction");
        const previous = previousReactions.get(item.dataset.comment);
        const id = item.dataset.comment;
        if (
          reaction &&
          previous &&
          previous.dataset.reactions !== reaction.dataset.reactions
        )
          reactionSwaps.set(id, {
            from: previous,
            to: reaction.dataset.reactions,
            started: performance.now(),
          });
        const swap = reactionSwaps.get(id);
        const elapsed = swap ? performance.now() - swap.started : 470;
        if (
          reaction &&
          swap &&
          elapsed < 470 &&
          swap.to === reaction.dataset.reactions
        ) {
          const leaving = el("span", "reaction-leaving");
          leaving.setAttribute("aria-hidden", "true");
          for (const child of swap.from.children) {
            if (child.classList.contains("reaction-leaving")) continue;
            const copy = child.cloneNode(true);
            leaving.append(copy);
          }
          const arriving = [...reaction.children];
          reaction.append(leaving);
          const exit = leaving.animate(
            [
              { opacity: 1, transform: "scale(1)" },
              { opacity: 0, transform: "scale(.2, .35)" },
            ],
            { duration: 110, easing: "ease-in", fill: "forwards" },
          );
          exit.currentTime = elapsed;
          exit.finished
            .then(() => leaving.remove(), () => leaving.remove());
          for (const emoji of arriving) {
            const enter = emoji.animate(
              [
                { opacity: 0, transform: "scale(.25, .4)", offset: 0 },
                { opacity: 1, transform: "scale(1.16, .92)", offset: 0.38 },
                { opacity: 1, transform: "scale(.95, 1.07)", offset: 0.6 },
                { opacity: 1, transform: "scale(1.025, .985)", offset: 0.8 },
                { opacity: 1, transform: "scale(1)", offset: 1 },
              ],
              {
                duration: 380,
                delay: 90,
                easing: "ease-in-out",
                fill: "backwards",
              },
            );
            enter.currentTime = elapsed;
            void enter.finished
              .then(() => {
                if (reactionSwaps.get(id) === swap) reactionSwaps.delete(id);
              })
              .catch(() => {});
          }
        }
      }
    }
    openingPreview = false;
    const messages = dialog.querySelector(".messages");
    // A phone's thread sheet shows only part of a long thread: open it on the latest
    // comment, beside the reply field, the way chats do.
    const toLatest = changing && !!selected && !draft && !account && isCompactReview(innerWidth, innerHeight);
    if (messages) messages.scrollTop = toLatest ? messages.scrollHeight : scroll;
    // Comments can still grow as the sheet settles (tags, images, fonts): stay on the
    // latest one for a moment, unless the reader scrolls first.
    if (messages && toLatest) {
      const pin = () => (messages.scrollTop = messages.scrollHeight);
      const settle = new ResizeObserver(pin);
      for (const child of messages.children) settle.observe(child);
      const stop = () => settle.disconnect();
      setTimeout(stop, 1200);
      for (const type of ["wheel", "pointerdown", "keydown"]) messages.addEventListener(type, stop, { once: true, passive: true });
    }
    if (account && !changing) dialog.scrollTop = accountScroll;
    if (focusKey) {
      const next = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-focus-key="${focusKey}"]`,
      );
      if (next) {
        next.focus({ preventScroll: true });
        if (caret != null)
          next.setSelectionRange(caret, caret);
      }
    }
  }
  let dialogSize: ResizeObserver | undefined;
  let outlineUntil = 0;
  // The target outline flashes when a thread opens in the sidebar, and returns
  // while its header or messages are pointed at or focused. Before/After
  // switches hide it so only the change moves.
  let outlineShown = false,
    outlineHover = false,
    outlineTimer = 0;
  // A list card that is pointed at or focused outlines its target too, and
  // raises its pin. hotCard is the one shown.
  let hotCard = "",
    hoverCard = "",
    focusCard = "",
    hotTimer = 0;
  function setHot(id = hoverCard || focusCard) {
    clearTimeout(hotTimer);
    if (id === hotCard) return;
    hotCard = id;
    for (const pin of pins.querySelectorAll<HTMLElement>(".pin"))
      pin.classList.toggle("hot", pin.dataset.thread === id);
    updateHover();
  }
  function showOutline(on: boolean, ms = 0) {
    clearTimeout(outlineTimer);
    outlineShown = on;
    updateHover();
    if (ms) outlineTimer = setTimeout(() => showOutline(outlineHover), ms);
  }
  let cardChoice: { view?: string; side?: number } = {};
  const CONTROLS =
    'button,a[href],input,select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="switch"],[role="tab"],[role="menuitem"],[tabindex]:not([tabindex="-1"]),[contenteditable="true"],label';
  /** Visible host controls a card at this pin could reach: read once per placement decision. */
  function nearbyControls(pin: Edges, width: number, height: number): Edges[] {
    const reach = { left: pin.left - width - 16, right: pin.right + width + 16, top: pin.top - height - 16, bottom: pin.bottom + height + 16 };
    const found: Edges[] = [];
    for (const element of document.querySelectorAll(CONTROLS)) {
      if (element === host || host.contains(element)) continue;
      const r = element.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.width * r.height > 60000) continue;
      if (r.right < reach.left || r.left > reach.right || r.bottom < reach.top || r.top > reach.bottom) continue;
      // The pin's own target is the anchor, scored separately.
      if (r.left <= pin.left && r.right >= pin.right && r.top <= pin.top && r.bottom >= pin.bottom) continue;
      found.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      if (found.length >= 200) break;
    }
    return found;
  }
  function positionDialog() {
    const availableHeight = screenHeight();
    const dialog = dialogs.firstElementChild as HTMLElement | null;
    if (!dialog || account) return;
    const thread = threads.find((t) => t.id === selected);
    const missing = dialog.querySelector<HTMLElement>(".thread-anchor-status");
    if (missing) missing.hidden = !!(thread && onThreadPage(thread) && resolveAnchor(thread.anchor));
    // In the sidebar only the target outline moves; follow a Before/After morph.
    if (dialogs.classList.contains("thread-pane")) {
      const running = outlineUntil;
      outlineUntil = performance.now() + 500;
      const step = () => {
        updateHover();
        if (performance.now() < outlineUntil) requestAnimationFrame(step);
        else outlineUntil = 0;
      };
      if (!running) step();
      return;
    }
    if (compactSidebar && dialog.querySelector("textarea:focus")) {
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      dialog.style.maxHeight = `${Math.max(0, availableHeight - 24)}px`;
      const position = mobileComposerPosition(
        innerWidth,
        availableHeight,
        top,
        dialog.offsetWidth,
        dialog.offsetHeight,
      );
      cardFollow.place(dialogKey, dialog, position.x, position.y, true);
      dialog.style.bottom = "auto";
      dialog.style.transformOrigin = "bottom center";
      positionNotice();
      return;
    }
    // Stay inside what's visible: the frame when framed, above the toolbar otherwise.
    // Content that loads later (design change cards) re-runs this through the observer.
    const bottom = framed ? Math.min(availableHeight, frameRect().bottom) - 12 : compactSidebar ? availableHeight : availableHeight - 92;
    dialog.style.maxHeight = `${bottom - 12}px`;
    (dialogSize ??= new ResizeObserver(() => positionDialog())).observe(dialog);
    const anchor = draft ?? (thread && onThreadPage(thread) ? thread.anchor : null);
    // Areas and design changes are about a region: open beside it, not over it.
    let around: { left: number; top: number; right: number; bottom: number } | undefined;
    let pinRect: ReturnType<typeof pinEdges> | undefined;
    let anchorBox: Edges | undefined;
    const pin =
      draggedPin?.id === selected
        ? draggedPin
        : anchor
          ? (() => {
              const rect = locateAnchor(anchor);
              if (!rect.attached) {
                around = draft ? draftOverlays.get(draft)?.bounds : undefined;
                if (!around) return attachedKey === dialogKey ? false : null;
                return { x: around.left, y: around.top };
              }
              attachedKey = dialogKey;
              anchorBox = rect.component;
              around =
                rect.width > 16 && rect.height > 16
                  ? { left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height }
                  : (draft ? draftBeside : designProposal.test(thread?.comments[0]?.body ?? ""))
                    ? rect.component
                    : undefined;
              const indicator =
                selected &&
                pins.querySelector<HTMLElement>(
                  `[data-thread="${CSS.escape(selected)}"]`,
                );
              pinRect = indicator ? pinEdges(indicator) : undefined;
              return indicator ? indicatorPoint(indicator, rect) : rect;
            })()
          : null;
    if (pin === false) {
      if (draft && draftText.trim()) parkedDraft = { anchor: draft, text: draftText };
      return dismiss();
    }
    const follow = draggedPin?.id === selected;
    // A card whose pin has scrolled away fades out until it's back, unless it holds a reply.
    // Inert too, so its controls leave the tab order while it is invisible.
    const away = !compactSidebar && !!pin && (pin.y < 0 || pin.y > availableHeight) && !dialog.querySelector("textarea")?.value.trim();
    if (away && !dialog.inert && dialog.contains(shadow.activeElement)) focusAfterThread(selected, true);
    dialog.toggleAttribute("data-away", away);
    dialog.inert = away;
    const updateOrigin = () => {
      dialog.style.transformOrigin =
        !pin || pin.x < dialog.offsetLeft + dialog.offsetWidth / 2
          ? "top left"
          : "top right";
    };
    const placement = !follow && dialogKey && cardPlacements.get(dialogKey);
    if (placement) {
      const p = constrain(
        placement,
        dialog.offsetWidth,
        dialog.offsetHeight,
        html.clientWidth,
        availableHeight,
      );
      cardFollow.place(dialogKey, dialog, p.x, p.y, follow);
      updateOrigin();
      positionNotice();
      return;
    }
    // Phones dock the thread as a sheet behind the toolbar, clear of its element.
    let x = (innerWidth - 354) / 2,
      y = compactSidebar ? bottom : availableHeight - 450;
    const right =
      expanded && !compactSidebar
        ? 396
        : 12;
    const w = dialog.offsetWidth,
      h = dialog.offsetHeight;
    // The pin's point is on screen, after any Frame scale; the card itself is never scaled.
    if (pin && !compactSidebar)
    {
      const spot = pinRect?.width && !follow ? pinRect : pinBox(pin);
      // One decision per open and per viewport size; scrolling and typing keep the side.
      const view = `${dialogKey}|${innerWidth}x${innerHeight}`;
      if (cardChoice.view !== view) cardChoice = { view };
      ({ x, y } = placeCard(spot, w, h, { left: 12, top: 12, right: innerWidth - right, bottom }, {
        anchor: anchorBox && anchorBox.right > anchorBox.left ? anchorBox : undefined,
        targets: () => nearbyControls(spot, w, h),
        choice: cardChoice,
      }));
    }
    // Right, then left, then below, then above the region, 14px clear of it.
    // A region too wide for either side takes the roomier of below and above,
    // shortening the card to fit rather than covering the region.
    if (around && !compactSidebar && !follow) {
      const below = bottom - around.bottom - 14,
        above = around.top - 26;
      if (around.right + 14 + w <= innerWidth - right) [x, y] = [around.right + 14, around.top];
      else if (around.left - 14 - w >= 12) [x, y] = [around.left - 14 - w, around.top];
      else if (Math.max(below, above) >= Math.min(h, 200)) {
        const room = below >= h || below >= above ? below : above;
        dialog.style.maxHeight = `${room}px`;
        [x, y] = [around.left, room === below ? around.bottom + 14 : around.top - 14 - Math.min(h, room)];
      }
    }
    cardFollow.place(
      dialogKey,
      dialog,
      Math.max(12, Math.min(x, innerWidth - dialog.offsetWidth - right)),
      Math.max(12, Math.min(y, bottom - dialog.offsetHeight)),
      follow,
    );
    updateOrigin();
    positionNotice();
  }
  function openAccount() {
    if (designActive) setDesignMode(false);
    cancelThreadRequest();
    cancelPinMove();
    clearTimeout(accountOpenTimer);
    profileDraft = null;
    mode = false;
    const mobile = compactSidebar;
    const revealPanel = mobile && !expanded;
    if (revealPanel) toggleExpanded(true);
    const show = () => {
      accountOpenTimer = 0;
      if (destroyed || (mobile && !expanded)) return;
      account = true;
      render();
      focusAccount();
    };
    show();
  }
  function focusAccount() {
    queueMicrotask(() => {
      if (!account) return;
      const mobile = compactSidebar;
      const target = mobile
        ? dialogs.querySelector<HTMLElement>(".account-dialog")
        : dialogs.querySelector<HTMLElement>("input,button");
      if (mobile && target) target.tabIndex = -1;
      target?.focus({ preventScroll: true });
    });
  }
  const anchorElement = resolveAnchor;
  const locateAnchor = measureAnchor;
  function siteElementAt(x: number, y: number) {
    return (
      pageElementsAt(x, y)
        .find((element) => element !== host && !host.contains(element)) ?? null
    );
  }
  // Portals (dialogs, popovers) render into body outside pageRoot, so the
  // whole body is pickable unless the host narrows it with pickRoots.
  function pickable(element: Element | null): element is Element {
    const page = pageDocument();
    return (
      !!element &&
      element !== framedRoot() &&
      element !== page.body &&
      // In the viewport iframe all of its body is pickable; pickRoots name this page's elements.
      (page === document && options.pickRoots ? [surface, ...options.pickRoots()] : [page.body]).some(
        (root) => root.contains(element),
      )
    );
  }
  function sourceLink(source: string, line?: number) {
    return options.sourceUrl?.(source, options.branch) ??
      `https://github.com/${options.repo}/blob/${encodeURIComponent(options.branch)}/${source.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
  }
  function ensureDesignController() {
    if (designController) return Promise.resolve(designController);
    if (!designControllerPromise) {
      designControllerPromise = import("./design-mode.js")
        .then(({ createDesignMode }) => {
          const controller = createDesignMode({
            root: shadow,
            panelRoot: sidebar,
            host,
            shortcutHelp: openShortcutHelp, visibility: shortcuts.visibility, keys: designKeys,
            reservedKey: event => Object.values(shortcuts).some(shortcut => matchesShortcut(event, shortcut)),
            design: options.design,
            sourceHref: sourceLink,
            page,
            onInspectorChange: setDesignInspector,
            focusToolbar: () => toolbar.querySelector<HTMLElement>('[data-menu-item="design"]')?.focus({ preventScroll: true }),
            bounds: element => framed && inFramePage(element) ? heldFrameRect() : undefined,
            flip() {
              if (!edgeSidebar || !expanded || designDragged || edgeMorphing) return;
              const from = sidebar.getBoundingClientRect();
              placeSidebar({ x: html.clientWidth - from.right, y: from.top });
              designMoved = true;
              sidebar.animate(
                [{ transform: `translateX(${from.left - sidebar.getBoundingClientRect().left}px)` }, {}],
                { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" },
              );
            },
            targetAt(x, y) {
              const target = siteElementAt(x, y);
              return pickable(target) ? target : null;
            },
            onComment(element, proposal) {
              const center = (target: Element) => {
                const rect = screenRect(target);
                return {
                  x: (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2,
                  y: (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2,
                };
              };
              const anchor = viewportShown
                ? captureAnchor(commentAnchorTarget(element, framedRoot(), options.anchorTarget), center(element), center(element), options.source)
                : undefined;
              setDesignMode(false);
              draftText = "";
              draftProposal = proposal ?? "";
              draftTags = [];
              const target = anchor ? resolveAnchor(anchor) ?? framedRoot() : element;
              const point = center(target);
              composeAt(target, point, point, true, anchor);
            },
            onExit: () => setDesignMode(false),
          });
          if (destroyed) {
            controller.destroy();
            return null;
          }
          designController = controller;
          controller.setActive(designActive);
          render();
          const queued = queuedDesignPick;
          queuedDesignPick = null;
          if (designActive && queued?.target.ownerDocument === pageDocument())
            controller.pick(queued.target, queued.precise);
          return controller;
        })
        .catch(() => {
          setDesignMode(false);
          return null;
        })
        .finally(() => { designControllerPromise = null; });
    }
    return designControllerPromise;
  }
  async function openThreadInDesign(thread: Thread) {
    if (!designEnabled || destroyed) return;
    if (!here(thread)) {
      const url = new URL(thread.page, location.origin);
      url.searchParams.set("comment", thread.id);
      url.searchParams.set("comment-view", "design");
      await go(url);
      return;
    }
    if (!onThreadPage(thread)) {
      notify("Design is unavailable until this comment’s page is reached.");
      return;
    }
    const target = resolveAnchor(thread.anchor);
    if (!target || !pickable(target) || !locateAnchor(thread.anchor).attached) {
      notify("Design is unavailable: this comment’s element isn’t visible on this page.");
      return;
    }
    setDesignMode(true);
    const controller = await ensureDesignController();
    if (!controller || !designActive || destroyed || selected !== thread.id || !here(thread)) return;
    if (!target.isConnected || resolveAnchor(thread.anchor) !== target) {
      setDesignMode(false);
      notify("Design is unavailable: this comment’s element has changed.");
      return;
    }
    controller.select(target);
    controller.setReturnAction({ label: "Back to comment", run: () => setDesignMode(false) });
  }
  // Cards beside a stacked pin clear the whole fanned row, so the other pins stay reachable.
  function pinEdges(pin: Element) {
    const stack = pin.parentElement!;
    if (!stack.matches(".pin-stack")) return pin.getBoundingClientRect();
    const rect = stack.getBoundingClientRect();
    const width = Math.min(stack.children.length, 6) * 38 + 4;
    const left = stack.dataset.pointer === "right" ? rect.right - width : rect.left;
    const top = stack.hasAttribute("data-below") ? rect.top : rect.bottom - 38;
    return { left, right: left + width, top, bottom: top + 38, width };
  }
  function indicatorPoint(
    pin: HTMLElement,
    fallback: { x: number; y: number },
  ) {
    if (!pin.closest(".pin-stack") || pin.dataset.dragging) return fallback;
    const bounds = pin.getBoundingClientRect();
    return {
      x: bounds.left + (pin.dataset.pointer === "right" ? 25 : 9),
      y: bounds.top + 28,
    };
  }
  function canMovePin(thread: Thread) {
    return !!api.user && (api.user.verified || thread.comments[0]?.author.id === api.user.id);
  }
  // The author, or anyone who may resolve, chooses whether a comment follows persistent layout.
  const canScope = (thread: Thread) => guestResolve || canMovePin(thread);
  function setScope(thread: Thread) {
    if (!api.user && (!guests || !guestName.trim())) return openAccount();
    const scope = everyPage(thread) ? "page" : "all";
    run(async () => {
      await saveOptimistic(
        changeThread(thread.id, (current) => ({ ...current, scope })),
        async (id) => {
          if (!api.user) await api.guest(guestName);
          await api.request(`threads/${id(thread.id)}`, "PATCH", { scope });
        },
      );
      notify(`Shown on ${scope === "all" ? "all pages" : "its own page"}`);
    });
  }
  function cancelPinMove() {
    pinMoveRevision++;
    pinMove?.cancel();
  }
  async function beginPinMove(thread: Thread) {
    cancelPinMove();
    const revision = pinMoveRevision;
    const session = sessionRevision;
    if (pending || !canMovePin(thread)) return;
    const module = await import("./pin-move.js").catch(() => null);
    if (!module) { notify("Moving is unavailable. Try again."); return; }
    if (destroyed || revision !== pinMoveRevision || session !== sessionRevision || !canMovePin(thread)) return;
    const pin = pins.querySelector<HTMLButtonElement>(`.pin[data-thread="${CSS.escape(thread.id)}"]`);
    const rect = locateAnchor(thread.anchor);
    if (!here(thread) || !rect.attached || !pin) {
      notify("This pin isn’t visible on this page. Open its page before moving it.");
      return;
    }
    const point = indicatorPoint(pin, rect);
    movingThread = thread.id;
    previewSuppressed = true;
    hidePreview();
    cardFollow.stop();
    pins.append(pin);
    Object.assign(pin.style, { position: "fixed", margin: "0", left: `${point.x}px`, top: `${point.y}px` });
    pinMove = module.startPinMove({
      root: shadow, pin, point,
      bounds: pinBounds,
      preview(point) {
        pin.dataset.pointer = pinDirection(point, innerWidth);
        pin.style.left = `${point.x}px`;
        pin.style.top = `${point.y}px`;
        draggedPin = { id: thread.id, ...point };
        positionDialog();
      },
      finish(point) {
        pinMove = null;
        movingThread = null;
        draggedPin = null;
        pinSnapshot = "";
        renderPins();
        positionDialog();
        dialogs.querySelector<HTMLElement>('summary[aria-label="Comment actions"]')?.focus({ preventScroll: true });
        if (!point || destroyed || !here(thread) || !canMovePin(thread)) return;
        const target = componentAt(point.x, point.y);
        if (!target) { notify("Pin unchanged. Choose an element on this page."); return; }
        const anchor = captureAnchor(
          commentAnchorTarget(target, framedRoot(), options.anchorTarget), point,
          { x: point.x + rect.width, y: point.y + rect.height }, options.source,
        );
        anchor.unstacked = true;
        cardPlacements.delete(thread.id);
        run(async () => {
          await saveOptimistic(
            changeThread(thread.id, current => ({ ...current, anchor })),
            async id => { await api.request(`threads/${id(thread.id)}`, "PATCH", { anchor }); },
          );
          notify("Pin moved");
        });
      },
    });
  }
  function componentAt(x: number, y: number): Element | null {
    const hit = siteElementAt(x, y);
    if (!pickable(hit)) return null;
    const target =
      hit.closest(
        "button,a,input,textarea,select,[role=button],[role=link],[data-comment-anchor],h1,h2,h3,h4,h5,h6,p,li,figure,svg,canvas,img,video",
      ) ?? hit;
    // SVG paths and text spans belong to the control or text block they render.
    const control = target.closest("button,a,[role=button],[role=link]");
    return pickable(control) ? control : target;
  }
  function updateHover() {
    // A thread open in the sidebar outlines what it discusses; its pin steps back.
    // A hovered list card outlines its target the same way.
    const docked = !mode && !!threadPanel();
    const id = docked
      ? selected
      : expanded && !draft && !threadPanel() &&
          sidebar.querySelector(`.list [data-thread="${CSS.escape(hotCard)}"]`) && hotCard;
    const thread = id && threads.find((t) => t.id === id);
    const spot = thread && onThreadPage(thread) && locateAnchor(thread.anchor);
    const target = spot && spot.attached && (spot.width && spot.height
      ? { left: spot.x, top: spot.y, right: spot.x + spot.width, bottom: spot.y + spot.height }
      : spot.component);
    hoverOutline.toggleAttribute("data-thread", !!target);
    pins.toggleAttribute("data-quiet", !!target && docked);
    pins.toggleAttribute("data-outlined", !!target && docked && outlineShown);
    if (target) {
      const element = anchorElement(thread.anchor);
      outline(target, spot.width && spot.height ? null : element, framed && !!element && inFramePage(element));
      if (docked && !outlineShown) hoverOutline.style.opacity = "0";
      return;
    }
    if (
      (!mode && !draft) ||
      drag ||
      (draft && draft.width > 0 && draft.height > 0)
    ) {
      hoverOutline.style.opacity = "0";
      if (!mode && !draft) {
        hoverTarget = null;
        hoverPoint = null;
      }
      return;
    }
    if (draft) hoverTarget = anchorElement(draft);
    if (mode && hoverPoint)
      hoverTarget = componentAt(hoverPoint.x, hoverPoint.y);
    if (mode && hoverTarget)
      hoverTarget = commentAnchorTarget(hoverTarget, framedRoot(), options.anchorTarget);
    if (!hoverTarget?.isConnected) {
      hoverOutline.style.opacity = "0";
      return;
    }
    outline(screenRect(hoverTarget), hoverTarget, framed && inFramePage(hoverTarget));
  }
  let outlinedElement: Element | null = null;
  function outline(
    rect: { left: number; top: number; right: number; bottom: number },
    element: Element | null,
    inFrame: boolean,
  ) {
    outlinedElement = element;
    hoverOutline.style.opacity = drawHighlight(
      hoverOutline,
      rect,
      element,
      inFrame ? frameRect() : undefined,
    ) ? "1" : "0";
  }
  function scheduleHover() {
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      updateHover();
    });
  }
  function render() {
    if (destroyed) return;
    host.classList.toggle("design-active", designActive);
    if (account && !expanded) {
      if (isCompactReview(innerWidth, innerHeight)) {
        account = false;
        openAccount();
      } else toggleExpanded(true);
      return;
    }
    scalePage();
    const composingMobile =
      !!draft &&
      !account &&
      isCompactReview(innerWidth, innerHeight);
    host.classList.toggle("mobile-composing", composingMobile);
    const mobileSheet = !designActive && !!selected && !composingMobile && isCompactReview(innerWidth, innerHeight);
    host.classList.toggle("mobile-sheet", mobileSheet);
    host.classList.toggle("review-sheet", mobileSheet && sheetFromList);
    sidebar.inert = compactSidebar
      ? !expanded || account
      : edgeSidebar
        ? !expanded
        : account;
    if (selected || draft || mode || hidden || commentsHidden || account) hidePreview(true);
    host.toggleAttribute("data-comments-hidden", commentsHidden);
    dialogs.style.display = commentsHidden && !account ? "none" : "";
    catcher.hidden = !mode;
    updateHover();
    hints.replaceChildren();

    renderToolbar();
    renderPins();
    renderList();
    renderDialog();
    if (viewReady && !options.onboarding && !commentsHidden && !rememberedView) {
      const scope = viewScope();
      const thread = expanded || compactSidebar ? selected : null;
      const key = JSON.stringify([scope, thread, designActive]);
      if (key !== savedView) {
        savedView = key;
        openStore.setView(thread || designActive ? { scope, thread, design: designActive } : null);
      }
    }
    const commentsPanel = sidebar.querySelector<HTMLElement>(".panel");
    if (commentsPanel) {
      commentsPanel.inert = designActive;
      commentsPanel.setAttribute("aria-hidden", String(designActive));
      commentsPanel.hidden = designActive;
    }
    if (designActive) {
      designController?.setInspectorOpen(expanded);
    }
    const head = sidebar.querySelector<HTMLElement>(".design-inspector__heading");
    if (head && !head.dataset.drag) {
      head.dataset.drag = "";
      dragSidebar(head);
    }
  }
  let drag: {
    x: number;
    y: number;
    element: Element;
    areaOnly: boolean;
    pointerId: number;
  } | null = null;
  let selection: HTMLElement | null = null;
  const pickGuard = guardPicks(host, () => mode, abort.signal);
  catcher.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    event.stopPropagation();
    const element = componentAt(event.clientX, event.clientY);
    const root = framedRoot();
    const hit = element ?? siteElementAt(event.clientX, event.clientY);
    const background = hit === root || hit === root.ownerDocument.body;
    if (!element && !background) return;
    hoverTarget = element;
    hoverPoint = null;
    hoverOutline.style.opacity = "0";
    drag = {
      x: event.clientX,
      y: event.clientY,
      element: element ?? root,
      areaOnly: !element,
      pointerId: event.pointerId,
    };
    catcher.setPointerCapture(event.pointerId);
    selection = el("div", "selection");
    shadow.append(selection);
  });
  catcher.addEventListener("pointermove", (event) => {
    if (!drag || !selection) {
      hoverPoint = { x: event.clientX, y: event.clientY };
      scheduleHover();
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    Object.assign(selection.style, {
      left: `${Math.min(drag.x, event.clientX)}px`,
      top: `${Math.min(drag.y, event.clientY)}px`,
      width: `${Math.abs(drag.x - event.clientX)}px`,
      height: `${Math.abs(drag.y - event.clientY)}px`,
    });
  });
  // Design mode comments are about the whole element, so their composer opens beside it.
  let draftBeside = false;
  function composeAt(
    element: Element,
    start: { x: number; y: number },
    end = start,
    beside = false,
    existingAnchor?: Anchor,
  ) {
    cancelThreadRequest();
    revealComments();
    draftBeside = beside;
    hidePreview();
    let overlay = element.closest(reviewOverlay);
    const area = start.x !== end.x || start.y !== end.y;
    if (area && !overlay) {
      const corners = [end, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }];
      for (const point of corners) {
        overlay = siteElementAt(point.x, point.y)?.closest(reviewOverlay) ?? null;
        if (overlay) break;
      }
    }
    if (area && overlay) {
      const bounds = screenRect(overlay);
      const clamp = (point: typeof start) => ({
        x: Math.max(bounds.left, Math.min(point.x, bounds.right)),
        y: Math.max(bounds.top, Math.min(point.y, bounds.bottom)),
      });
      start = clamp(start);
      end = clamp(end);
      element = overlay;
    } else if (!existingAnchor) {
      element = commentAnchorTarget(element, framedRoot(), options.anchorTarget);
    }
    const anchor = draft = existingAnchor ?? captureAnchor(element, start, end, options.source, !!overlay && area);
    if (overlay) draftOverlays.set(anchor, { target: element, bounds: {
      left: Math.min(start.x, end.x), top: Math.min(start.y, end.y),
      right: Math.max(start.x, end.x), bottom: Math.max(start.y, end.y),
    } });
    // The viewport iframe's anchor is already in its own document coordinates.
    if (!existingAnchor && framed && !viewportShown) {
      // Store document coordinates, not the scaled frame's.
      const frame = surface.getBoundingClientRect(),
        scale = appliedScale * htmlZoom();
      draft.pageX = (Math.min(start.x, end.x) - frame.left) / scale + surface.scrollLeft;
      draft.pageY = (Math.min(start.y, end.y) - frame.top) / scale + surface.scrollTop;
    }
    hoverTarget = element;
    mode = false;
    selected = null;
    account = false;
    editing = null;
    error = "";
    render();
    const focus = () => {
      if (draft !== anchor) return;
      // A thread pane sliding out of the sidebar still holds a reply box.
      dialogs.querySelector<HTMLTextAreaElement>('[data-focus-key="body"]')?.focus({ preventScroll: true });
      positionDialog();
    };
    // Snapshot starts in the composer. Let it copy the overlay before focus can dismiss it.
    if (overlay && canAttachImage()) void loadSnapshot().then(focus, focus);
    else focus();
  }
  catcher.addEventListener("pointerup", (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const target = drag;
    selection?.remove();
    selection = null;
    drag = null;
    if (!mode) return;
    pickGuard.release();
    const end = { x: event.clientX, y: event.clientY };
    const area = Math.abs(end.x - target.x) > 6 && Math.abs(end.y - target.y) > 6;
    if (area || !target.areaOnly) composeAt(target.element, target, area ? end : target);
    else updateHover();
  });
  catcher.addEventListener("pointerleave", () => {
    if (drag || draft) return;
    hoverPoint = null;
    hoverTarget = null;
    hoverOutline.style.opacity = "0";
  });
  const cancelArea = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    drag = null;
    selection?.remove();
    selection = null;
    hoverPoint = null;
    hoverTarget = null;
    hoverOutline.style.opacity = "0";
  };
  catcher.addEventListener("pointercancel", cancelArea);
  catcher.addEventListener("lostpointercapture", cancelArea);
  function geometry() {
    if (movingThread && !threads.some(thread => thread.id === movingThread && here(thread))) cancelPinMove();
    // A held spacing or resize handle moves every frame; pins and the dialog catch up once on release.
    if (handleHeld()) return;
    if (frame || destroyed || document.hidden) return;
    const currentPage = page();
    if (
      !activeNotice &&
      ((commentsHidden && !account) ||
        (!draft &&
          !selected &&
          !mode &&
          (hidden ||
            !threads.some(
              (thread) => (thread.page === currentPage || everyPage(thread)) && !thread.resolved,
            ))))
    )
      return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pinsScrolling) followPins();
      else renderPins();
      nudgePins();
      positionDialog();
      positionNotice();
      updateHover();
    });
  }
  const onScroll = (event: Event) => {
      // Palette's own pan notice is for others; pins already moved with the frame.
      if (panEvent) return;
      previewSuppressed = true;
      hidePreview();
      const target = event.target;
      // Sidebar and comment text scrolling do not move the page anchors.
      if (target === host || !target ||
        (target instanceof Node && target.getRootNode() === shadow)) return;
      const scroller = (target as Node).nodeType === Node.DOCUMENT_NODE ? (target as Document).scrollingElement : target;
      if (!isElement(scroller)) return;
      if (framed && frameBox.pan && target === document) {
        framePortals();
        frameControls?.update(frameArea, htmlZoom());
      }
      if (!movingThread) {
        pinsScrolling = true;
        cardFollow.hold(true);
        clearTimeout(pinScrollTimer);
        pinScrollTimer = setTimeout(() => {
          if (destroyed) return;
          pinSnapshot = "";
          pinsScrolling = false;
          cardFollow.hold(false);
          renderPins();
          nudgePins();
        }, 140);
      }
      geometry();
  };
  onHandleRelease(geometry, abort.signal);
  const scrollOptions = { capture: true, passive: true, signal: abort.signal };
  document.addEventListener("scroll", onScroll, scrollOptions);
  onFrame("scroll", onScroll, scrollOptions);
  for (const type of ["focusin", "focusout", "click"])
    dialogs.addEventListener(type, () => requestAnimationFrame(positionDialog), {
      signal: abort.signal,
    });
  window.visualViewport?.addEventListener(
    "scroll",
    () => {
      if (!isCompactReview(innerWidth, innerHeight)) return;
      scalePage();
      if (account || draft || selected) geometry();
    },
    { signal: abort.signal },
  );
  window.visualViewport?.addEventListener(
    "resize",
    () => {
      if (!isCompactReview(innerWidth, innerHeight)) return;
      scalePage();
      geometry();
    },
    { signal: abort.signal },
  );
  addEventListener(
    "resize",
    () => {
      syncResponsiveSidebar();
      scalePage();
      if (!compactSidebar) renderToolbar();
      geometry();
    },
    { signal: abort.signal },
  );
  onPage<KeyboardEvent>(
    shadow,
    "keydown",
    (event) => {
      const target = event.composedPath()[0];
      if ((account || (compactSidebar && expanded)) && event.key === "Tab") {
        const scope = account ? dialogs : designActive ? shadow.querySelector(".design-inspector") ?? shadow : shadow;
        const controls = [
          ...scope.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),summary,a[href],[tabindex]",
          ),
        ].filter(
          (control) =>
            control.tabIndex >= 0 &&
            control.getClientRects().length > 0 &&
            !control.closest("[inert]") &&
            (account || designActive ||
              !compactSidebar ||
              !!control.closest(".panel,.toolbar")),
        );
        const first = controls[0],
          last = controls.at(-1);
        if (
          event.shiftKey &&
          (shadow.activeElement === first ||
            !controls.includes(shadow.activeElement as HTMLElement))
        ) {
          event.preventDefault();
          last?.focus();
        } else if (
          !event.shiftKey &&
          (shadow.activeElement === last ||
            !controls.includes(shadow.activeElement as HTMLElement))
        ) {
          event.preventDefault();
          first?.focus();
        }
      }
      // Focus may sit in a nested shadow root that composedPath() can't see.
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      // Only true text entry pauses review keys; a focused button, switch or closed select keeps them.
      // With focus inside Frame's viewport iframe, the frame's focused element decides.
      if (active === pageFrame()) active = pageDocument().activeElement;
      const typing = textEntry(target) || textEntry(active) || event.isComposing;
      if (event.key === "Escape") {
        if (designActive) {
          if (!designController && !typing) {
            event.preventDefault();
            setDesignMode(false);
          }
          return;
        }
        if (picked.size) {
          event.preventDefault();
          return clearPicks();
        }
        if (event.defaultPrevented && !event.composedPath().includes(host)) return;
        // Hidden drafts and selection wait for Show comments; Escape belongs to the page.
        if (commentsHidden && !account) return;
        if (mode || draft || selected || account) {
          event.preventDefault();
          dismiss();
        } else if (expanded) {
          event.preventDefault();
          const origin = shadow.activeElement as HTMLElement | null;
          const inside = sidebar.contains(origin) || toolbar.contains(origin);
          toggleExpanded(false);
          // Closing the list must not drop focus to the page: stay on the toolbar button it started on, else land on one that shows.
          if (inside) keepFocus(origin, true);
        }
        return;
      }
      if (typing) return;
      if (toolbarDismissed && matchesShortcut(event, shortcuts.restore)) {
        event.preventDefault();
        restoreToolbar();
        return;
      }
      if (options.onboarding) return;
      if (matchesShortcut(event, shortcuts.comment)) {
        event.preventDefault();
        setMode(!commentMode);
      } else if (matchesShortcut(event, shortcuts.browse)) {
        event.preventDefault();
        setMode(false);
      } else if (designEnabled && matchesShortcut(event, shortcuts.design)) {
        event.preventDefault();
        setDesignMode(!designActive);
      } else if (matchesShortcut(event, shortcuts.comments)) {
        event.preventDefault();
        toggleReviewPanel();
      } else if (!designActive && matchesShortcut(event, shortcuts.visibility)) {
        event.preventDefault();
        setCommentsHidden(!commentsHidden);
      }
    },
    { signal: abort.signal },
  );
  onPage<PointerEvent>(
    shadow,
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      nearPoint = clientPoint(event);
      if (pins.dataset.size) nearFrame ||= requestAnimationFrame(markNear);
    },
    { passive: true, signal: abort.signal },
  );
  html.addEventListener(
    "pointerleave",
    () => {
      nearPoint = null;
      markNear();
    },
    { signal: abort.signal },
  );
  onPage<PointerEvent>(
    shadow,
    "pointerdown",
    (event) => {
      const path = event.composedPath();
      const reviewControl = path.some(
        (node) =>
          node instanceof Element &&
          node.getRootNode() === shadow &&
          node.matches(
            "button,input,textarea,summary,[role=menu],[role=listbox],.emoji-menu,.emoji-keyboard,.floating-notice,.palette-snapshot-viewer",
          ),
      );
      if (
        event.button === 0 &&
        (selected || draft) &&
        !commentsHidden &&
        !(draft && isCompactReview(innerWidth, innerHeight)) &&
        !account &&
        !path.includes(dialogs) &&
        !path.includes(toolbar) &&
        !path.includes(pins) &&
        // A Frame thread left open after posting yields to the next comment.
        !(mode && path.includes(catcher)) &&
        !reviewControl
      ) {
        if (draft && draftText.trim())
          parkedDraft = { anchor: draft, text: draftText };
        dismiss();
      }
      for (const menu of shadow.querySelectorAll<HTMLDetailsElement>(
        ".comment-menu[open]",
      )) {
        if (!event.composedPath().includes(menu)) menu.open = false;
      }
    },
    { signal: abort.signal },
  );
  const observer = new ResizeObserver(() => { framePortals(); geometry(); });
  observer.observe(surface);
  let mutationTimer = 0;
  const mutations = new MutationObserver((records) => {
    if (!host.isConnected) syncReviewLayer();
    if (records.some((record) => record.target === document.body)) framePortals();
    // Background host churn needs one refresh per burst, not per animation frame.
    if (draft || selected || mode || activeNotice) return geometry();
    if (!mutationTimer)
      mutationTimer = setTimeout(() => {
        mutationTimer = 0;
        geometry();
      }, 80);
  });
  mutations.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  watchHighlight(host, () => hoverOutline.style.opacity !== "0" ? [outlinedElement] : [], scheduleHover, abort.signal);
  dialogs.addEventListener("pointerdown", (event) => {
    if (account && event.target === dialogs) dismiss();
  });
  function checkPage() {
    if (destroyed || page() === lastPage) return;
    lastPage = page();
    rememberedView = null;
    // A proposal previewed on the last route never stays behind on this one.
    designModule?.resetDesignPreviews();
    designController?.clearSelection();
    designController?.setReturnAction(null);
    parkedDraft = null;
    selected = threadRequest?.id === selected ? selected : null;
    draft = null;
    render();
  }
  // Client-side routers change the URL without reloading; repaint pins right
  // away from the threads already in memory. The poll below still catches
  // routers that update the URL after these events fire.
  const onNavigate = () => setTimeout(() => (checkPage(), openDeepLink()));
  addEventListener("popstate", onNavigate, { signal: abort.signal });
  (
    window as Window & { navigation?: EventTarget }
  ).navigation?.addEventListener("navigatesuccess", onNavigate, {
    signal: abort.signal,
  });
  /** A host router owns redirect/rejection decisions; never override them with a reload. */
  async function go(url: URL) {
    const framed = pageFrame()?.contentWindow;
    if ((!framed && !options.navigate) || url.origin !== location.origin)
      return location.assign(url);
    const id = url.searchParams.get("comment");
    if (!id) return;
    cancelThreadRequest();
    cancelledLinks.delete(id);
    const request: ThreadRequest = { id, inspect: url.searchParams.get("comment-view") === "design", pending: true, rejected: false };
    threadRequest = request;
    if (selected === id) renderDialog();
    try {
      if (framed) {
        const resolve = options.frame?.resolveUrl;
        const destination = resolve ? resolve(url, framed.location) : url;
        if (destination?.origin !== location.origin) throw new Error();
        destination.searchParams.delete("comment");
        destination.searchParams.delete("comment-view");
        framed.location.assign(destination.href);
      } else await options.navigate!(url);
    } catch {
      request.rejected = true;
    }
    if (destroyed || threadRequest !== request) return;
    request.pending = false;
    checkPage();
    await openRequestedThread(request);
  }
  let linking: ThreadRequest | null = null;
  async function openRequestedThread(request: ThreadRequest) {
    const thread = threads.find((item) => item.id === request.id);
    if (!thread || linking === request || request.opened) return;
    linking = request;
    // A successful route can render its anchor after the router promise resolves.
    for (let wait = 0; wait < 5e3 && onThreadPage(thread) && !resolveAnchor(thread.anchor); wait += 100) {
      await new Promise((done) => setTimeout(done, 100));
      if (destroyed || threadRequest !== request) break;
    }
    if (linking === request) linking = null;
    if (destroyed || threadRequest !== request || !threads.some((item) => item.id === thread.id)) return;
    const url = new URL(location.href);
    if (url.searchParams.get("comment") === request.id) dropDeepLink(url);
    checkPage();
    request.opened = true;
    if (!expanded) toggleExpanded(true);
    selectThread(thread, true);
    if (request.inspect && onThreadPage(thread)) void openThreadInDesign(thread);
  }
  function dropDeepLink(url: URL) {
    url.searchParams.delete("comment");
    url.searchParams.delete("comment-view");
    history.replaceState(history.state, "", url);
  }
  /** Open ?comment=<id> once its page and anchor render, then drop the param. */
  async function openDeepLink() {
    const url = new URL(location.href);
    const id = url.searchParams.get("comment");
    if (id && cancelledLinks.has(id)) return dropDeepLink(url);
    if (threadRequest?.pending) return;
    // Remember the link before the comments load: a host redirect can drop the query first.
    if (id && threadRequest?.id !== id) {
      cancelThreadRequest();
      threadRequest = { id, inspect: url.searchParams.get("comment-view") === "design", pending: false, rejected: false };
    }
    const request = threadRequest;
    if (request) {
      if (!request.opened && threads.some((t) => t.id === request.id)) await openRequestedThread(request);
      return;
    }
    const view = rememberedView;
    if (!view || commentsHidden || toolbarDismissed) return;
    const thread = threads.find((t) => t.id === view.thread && here(t));
    // A signed-in refresh may arrive after the first cached or anonymous list.
    if (view.thread && !thread && connection !== "Live") return;
    rememberedView = null;
    if (view.scope !== viewScope()) return;
    selected = thread?.id ?? null;
    if (view.design && designEnabled) {
      if (thread) void openThreadInDesign(thread);
      else setDesignMode(true);
    }
    render();
  }
  function syncSession() {
    const next = new CommentsApi(options);
    if (next.token === api.token || (api.transient && !next.token))
      return false;
    api.cancelReads();
    api = next;
    projectLoaded = false;
    issue = null;
    connection = "Connecting";
    google = github = guests = guestResolve = privateProject = apiTokens = shareSupported = false;
    draft = parkedDraft = null;
    draftText = draftProposal = "";
    draftTags = [];
    replies.clear();
    replySelections.clear();
    recoveredDrafts.length = 0;
    queuedProfile = profileDraft = confirmedProfile = null;
    profileRevision++;
    clearTimeout(profileSaveTimer);
    hydrateThreads();
    render();
    run(loadProject);
    return true;
  }
  addEventListener(
    "storage",
    (event) => {
      if (
        event.storageArea === localStorage &&
        event.key === api.sessionKey &&
        event.newValue !== api.token
      )
        syncSession();
    },
    { signal: abort.signal },
  );
  addEventListener(
    "focus",
    () => {
      if (!syncSession()) polling?.wake();
    },
    {
      signal: abort.signal,
    },
  );
  const cardAt = (event: Event) =>
    (event.target as Element).closest?.<HTMLElement>(".list .thread-item")?.dataset.thread ?? "";
  // Moving between cards crosses gaps; settle briefly instead of flickering.
  const settleHot = () => {
    clearTimeout(hotTimer);
    hotTimer = setTimeout(() => setHot(), 80);
  };
  for (const [type, handle] of [
    ["pointerover", (event: Event) => (hoverCard = cardAt(event)) ? setHot() : settleHot()],
    ["pointerleave", () => { hoverCard = ""; settleHot(); }],
    ["focusin", (event: Event) => { focusCard = cardAt(event); setHot(); }],
    ["focusout", () => { focusCard = ""; settleHot(); }],
    ["scroll", () => { hoverCard = focusCard = ""; setHot(); }],
  ] as const)
    sidebar.addEventListener(type, handle, { capture: true, signal: abort.signal });
  polling = adaptivePolling({
    interval: Math.max(2000, options.pollInterval ?? 4000),
    enabled: () =>
      !destroyed &&
      !document.hidden &&
      navigator.onLine !== false &&
      !options.onboarding,
    active: () => expanded || account || mode || !!draft || !!selected,
    read: async () => {
      checkPage();
      return projectLoaded ? refresh() : loadProject();
    },
  });
  for (const event of ["online", "offline"])
    addEventListener(event, () => polling?.wake(), {
      signal: abort.signal,
    });
  if (designEnabled) {
    // Design owns the canvas as soon as its shortcut is active, even on a cold load.
    const capturePick = (event: MouseEvent) => {
      if (!designActive || designController || event.button !== 0 || event.composedPath().includes(host)) return;
      if (event.type === "pointerdown") {
        const { x, y } = clientPoint(event);
        const target = siteElementAt(x, y);
        queuedDesignPick = pickable(target) ? { target, precise: event.metaKey || event.ctrlKey } : null;
        if (!queuedDesignPick) return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const capture = { capture: true, signal: abort.signal };
    for (const type of ["pointerdown", "click"] as const) {
      document.addEventListener(type, capturePick, capture);
      onFrame(type, capturePick, capture);
    }
  }
  host.addEventListener("click", () => polling?.wake(false), {
    signal: abort.signal,
  });
  host.addEventListener("keydown", () => polling?.wake(false), {
    signal: abort.signal,
  });
  // Page listeners see Palette's events retargeted to the host <div>. Stop them
  // here so host shortcuts skip Palette's fields and open modals don't treat Palette
  // as outside interaction; Palette's own page handlers use onPage().
  if (options.isolateEvents !== false) {
    host.setAttribute("data-isolate", "");
    isolateEscape(host, abort.signal);
    for (const type of isolatedEvents)
      host.addEventListener(
        type,
        (event) => isolated(event, shadow) && event.stopPropagation(),
        { passive: true, signal: abort.signal },
      );
    // Moving focus into Palette fires focusout on the page element, which focus
    // traps answer by refocusing. Stop it before their document bubble listeners.
    document.addEventListener(
      "focusout",
      (event) => event.relatedTarget === host && event.stopImmediatePropagation(),
      { capture: true, signal: abort.signal },
    );
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        mutations.disconnect();
        clearTimeout(mutationTimer);
        mutationTimer = 0;
      } else {
        mutations.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        syncReviewLayer();
        framePortals();
        geometry();
      }
      if (document.hidden || !syncSession()) polling?.wake();
    },
    { signal: abort.signal },
  );
  const controller: CommentsController = {
    destroy() {
      if (destroyed) return;
      // The shell has no app of its own to show.
      if (shell) leaveShell();
      destroyed = true;
      frameControls?.destroy();
      cancelThreadRequest();
      cancelPinMove();
      polling?.stop();
      designController?.destroy();
      designModule?.resetDesignPreviews();
      api.cancelReads();
      stopLayoutMotion();
      sidebarTip?.hide();
      cancelAnimationFrame(mobileEnterFrame);
      clearTimeout(mutationTimer);
      clearTimeout(pinScrollTimer);
      clearTimeout(breatheTimer);
      clearTimeout(accountOpenTimer);
      clearTimeout(copiedPromptTimer);
      reactionSwaps.clear();
      void snapshotView?.then((module) => module.disposeSnapshots(shadow));
      cardFollow.stop();
      run(saveProfile);
      disposeAccentPicker?.();
      closePicker?.(true);
      for (const [dialog, dispose] of exitingDialogs) {
        dispose?.();
        dialog.getAnimations().forEach((animation) => animation.cancel());
        dialog.remove();
      }
      exitingDialogs.clear();
      pageMotion?.cancel();
      dockMotion?.stop();
      stopEdgeMotion(true);
      abort.abort();
      clearTimeout(toastTimer);
      clearTimeout(listScrollTimer);
      clearTimeout(githubTimer);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(hoverFrame);
      cancelAnimationFrame(nearFrame);
      cancelAnimationFrame(panFrameId);
      cancelAnimationFrame(noticeFrame);
      hidePreview();
      observer.disconnect();
      mutations.disconnect();
      themeWatch.disconnect();
      schemeQuery?.removeEventListener("change", retone);
      hostGuard.disconnect();
      cancelAnimationFrame(themeFrame);
      const scroll = framed && !laidViewport
        ? surface.scrollTop * htmlZoom()
        : scrollY / appliedScale;
      closeViewport();
      framePortals();
      if (framed || !edgeSidebar) {
        restorePage();
        scrollTo({ top: scroll, behavior: "instant" });
      }
      toolbarSize.disconnect();
      toolbarRoot.unmount();
      host.remove();
      instances.delete(document);
      const slot = window as unknown as ControllerSlot;
      if (slot[CONTROLLER_KEY] === controller) delete slot[CONTROLLER_KEY];
    },
    comment(element) {
      const compose = () => {
        if (destroyed || !element.isConnected) return;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        composeAt(element, {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      };
      if (expanded && !inFrame()) {
        toggleExpanded(false);
        if (pageMotion && pageTransitioning)
          void pageMotion.finished.then(compose).catch(() => {});
        else compose();
      } else compose();
    },
    open() {
      if (destroyed) return;
      restoreToolbar();
      toggleExpanded(true);
    },
    restore() {
      if (destroyed || !toolbarDismissed) return;
      restoreToolbar();
    },
    close() {
      if (destroyed) return;
      dismiss();
      toggleExpanded(false);
    },
    async refresh() {
      await refresh();
    },
  };
  instances.set(document, { scope, controller });
  (window as unknown as ControllerSlot)[CONTROLLER_KEY] = controller;
  restoring = !!shell || (!options.onboarding && openStore.get());
  rememberedView = options.onboarding ? null : openStore.view(viewScope());
  if (toolbarDismissed) rememberedView = null;
  viewReady = true;
  scalePage();
  const cached = options.onboarding ? null : api.cached();
  knownThreads ||= cached !== null;
  const reopen = restoring;
  restoring = true;
  if (cached) optimistic.replace(visibleThreads(cached));
  render();
  if (edgeSidebar) {
    // Park without the 320ms transition so the collapsed state is applied in
    // the first paint instead of sliding across the screen on load.
    sidebar.style.transition = "none";
    positionSidebar();
    void sidebar.offsetWidth;
    sidebar.style.transition = "";
  }
  // Hidden comments keep a remembered open sidebar for Show comments.
  revealExpanded = reopen && commentsHidden;
  restoring = reopen && !commentsHidden;
  if (restoring) {
    // Reopen where the reviewer left off: no frame, dock or card motion; one fade.
    toggleExpanded(true);
    restoring = false;
    if (!reducedMotion())
      for (const node of [host, framed ? surface : null])
        node?.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        });
  }
  if (shell) {
    // Palette started in its shell: the guard's fallback stands down.
    claimShell(shell);
    shellReady = true;
    if (!canFrame) leaveShell("Single-copy mode needs the app's root element in the page's HTML.");
    else if (!expanded) toggleExpanded(true);
  }
  void openDeepLink();
  async function loadProject() {
    const client = api;
    const token = client.token;
    let config: {
      github: boolean;
      google?: boolean;
      guests: boolean;
      guestResolve: boolean;
      private?: boolean;
      tokens?: boolean;
      share?: boolean;
      silentSignIn?: boolean;
      snapshots?: import("./snapshot.js").SnapshotLimits;
    };
    // Settle a stored session before starting reads: an expired token clears
    // session-bound reads, including a config launched alongside restore.
    try {
      await client.restore();
    } catch {
      /* An expired guest session can be renewed by entering a name. */
    }
    if (destroyed || client !== api) return;
    if (token !== client.token) hydrateThreads();
    renderToolbar();
    if (account) renderDialog();
    // Once the session is settled, threads and config can load in parallel.
    const listed = refresh();
    listed.catch(() => {});
    try {
      config = await client.request("config");
    } catch (reason) {
      if (
        destroyed ||
        client !== api ||
        (reason instanceof DOMException && reason.name === "AbortError")
      )
        return;
      const next = connectionIssue(reason);
      const changed = issue?.detail !== next.detail;
      issue = next;
      connection = "Offline";
      if (changed) render();
      throw reason;
    }
    if (destroyed || client !== api) return;
    projectLoaded = true;
    google = !!config.google;
    github = config.github;
    guests = config.guests;
    guestResolve = config.guestResolve;
    privateProject = !!config.private;
    apiTokens = config.tokens === true;
    snapshotLimits = config.snapshots;
    shareSupported = config.share === true;
    // The list may already have failed with an expected anonymous 401.
    // Publish auth options before awaiting it so an open account can sign in.
    render();
    if (config.silentSignIn === true && !client.token && !options.onboarding)
      void silentSignIn().catch(() => {});
    // The list already shows why it is empty, so a signed-out 401 needs no
    // notice, which would also outlive a silent sign-in that is about to land.
    const changed = await listed.catch((reason: unknown) => {
      if (accessError) return false;
      throw reason;
    });
    if (destroyed || client !== api) return;
    void openDeepLink();
    render();
    return changed;
  }
  if (!options.onboarding?.inProject)
    void loadProject().finally(() => polling?.wake(false)).catch(loadFailed);
  // Motion drives sidebar and dock moves only; fetch it once mount work is done.
  const prefetch = () => void loadMotion().catch(() => {});
  if ("requestIdleCallback" in window) requestIdleCallback(prefetch, { timeout: 2e3 });
  else setTimeout(prefetch, 200);
  return controller;
}
