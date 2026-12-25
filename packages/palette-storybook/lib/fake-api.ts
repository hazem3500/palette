// An in-memory Palette server behind window.fetch. Response shapes follow
// packages/komo/server/index.ts; only requests to ENDPOINT are answered, and
// nothing ever reaches the network.
import type { Identity, Thread } from "../../komo/src/types.ts";
import { ENDPOINT, me } from "./fixtures.ts";

/** How the server behaves for the story. */
export type Network = "online" | "pending" | "error" | "offline";

export type ServerState = {
  threads: Thread[];
  /** null: signed out (GET /me answers 401). */
  user: Identity | null;
  network: Network;
  /** Milliseconds before each answer. */
  latency: number;
  /** Every write the widget sent, newest last; handy in a play function. */
  writes: { method: string; path: string; body: unknown }[];
};

export const server: ServerState = { threads: [], user: me, network: "online", latency: 30, writes: [] };

export function resetServer(next: Partial<ServerState> = {}) {
  Object.assign(server, { threads: [], user: me, network: "online", latency: 30, writes: [] }, next);
  setOnline(server.network !== "offline");
}

let online = true;
function setOnline(value: boolean) {
  online = value;
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}
Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => online });

const json = (value: unknown, status = 200) => Response.json(value, { status });
let ids = 0;
const id = () => `n${++ids}`;

/** A small PNG that stands in for a screenshot someone attached. */
async function attachment(): Promise<Blob> {
  const canvas = new OffscreenCanvas(480, 280);
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#f7f7f8";
  pen.fillRect(0, 0, 480, 280);
  pen.fillStyle = "#2563eb";
  [90, 110, 100, 130, 120, 150, 170, 190].forEach((height, i) => pen.fillRect(24 + i * 56, 250 - height, 36, height));
  pen.fillStyle = "#18181b";
  pen.fillRect(330, 40, 130, 44);
  pen.fillStyle = "#fff";
  pen.font = "600 16px system-ui, sans-serif";
  pen.fillText("Legend", 360, 68);
  pen.strokeStyle = "#e11d48";
  pen.lineWidth = 4;
  pen.strokeRect(318, 28, 154, 90);
  return canvas.convertToBlob({ type: "image/png" });
}

function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    });
  });
}

async function answer(url: URL, method: string, body: any): Promise<Response> {
  const path = url.pathname.slice(new URL(ENDPOINT).pathname.length).replace(/\/$/, "");
  if (method !== "GET") server.writes.push({ method, path, body });
  if (server.network === "error")
    return json({ error: "Something went wrong on our side. Try again in a minute.", code: "internal" }, 500);
  const user = server.user;
  const find = (threadId: string) => server.threads.find((thread) => thread.id === threadId);

  if (path === "me") {
    if (!user) return json({ error: "Sign in to continue.", code: "unauthorized" }, 401);
    if (method === "DELETE") return json({ ok: true });
    return json({ user, settings: { shareComments: true } });
  }
  if (path === "me/settings") return json({ ok: true });
  if (path === "auth/guest") {
    const guest = { id: `guest:${id()}`, name: String(body?.name ?? "Guest"), verified: false };
    server.user = guest;
    return json({ token: "storybook-guest", user: guest });
  }
  if (path === "config")
    return json({
      repo: "hazem3500/palette",
      github: false,
      google: true,
      guests: true,
      private: false,
      guestResolve: true,
      tokens: true,
      silentSignIn: false,
      share: true,
      commentImages: true,
      snapshots: { readiness: true, guests: false, maxImageBytes: 250_000, maxHtmlBytes: 20_000 },
    });
  if (path === "usage") return json({ hosted: false, projects: null, comments: { used: server.threads.length, limit: null } });
  if (path === "account/tokens") return json(method === "GET" ? { tokens: [] } : { ok: true });
  if (path === "workspace")
    return json({ sites: ["https://northwind.example"], suggested: ["https://preview.northwind.example"] });
  if (path === "project" && method === "GET")
    return json({
      project: "storybook",
      access: "public",
      hosted: false,
      members: [
        { id: me.id, name: me.name, email: "alex@northwind.example" },
        { id: "sam", name: "Sam Lee", email: "sam@northwind.example" },
      ],
      invites: [{ email: "taylor@northwind.example" }],
    });
  if (path === "project/sites" && method === "GET") return json({ sites: ["https://northwind.example"], fixed: [] });
  if (path === "project/webhook" && method === "GET")
    return json({ url: "", events: [], enabled: false, secretConfigured: false, deliveryAvailable: false, supportedEvents: ["thread.created", "comment.created"] });

  if (path === "threads" && method === "GET") {
    if (!user) return json({ error: "Sign in to see comments.", code: "unauthorized" }, 401);
    return json({ threads: structuredClone(server.threads), next: null });
  }
  if (path === "threads" && method === "POST") {
    const now = Date.now();
    const first = { id: id(), body: String(body.body), author: user ?? me, createdAt: now, editedAt: null, reactions: {} };
    const thread: Thread = {
      id: id(),
      page: body.page ?? "/",
      anchor: body.anchor,
      resolved: false,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
      tags: body.tags ?? [],
      ...(body.scope && { scope: body.scope }),
      comments: [first],
    };
    server.threads.push(thread);
    return json({ id: thread.id, commentId: first.id });
  }

  const parts = path.split("/");
  if (parts[0] === "threads" && parts[1]) {
    const thread = find(parts[1]);
    if (!thread) return json({ error: "That comment was deleted.", code: "not_found" }, 404);
    if (parts.length === 2) {
      if (method === "DELETE") server.threads = server.threads.filter((t) => t !== thread);
      else if (method === "PATCH") {
        Object.assign(thread, body);
        if ("resolved" in body) thread.resolvedBy = body.resolved ? user : null;
        thread.updatedAt = Date.now();
      }
      return json({ ok: true });
    }
    if (parts[2] === "comments" && parts.length === 3 && method === "POST") {
      const next = { id: id(), body: String(body.body), author: user ?? me, createdAt: Date.now(), editedAt: null, reactions: {} };
      thread.comments.push(next);
      thread.updatedAt = next.createdAt;
      return json({ id: next.id });
    }
    const comment = thread.comments.find((c) => c.id === parts[3]);
    if (parts[2] === "comments" && comment) {
      if (parts[4] === "image") return new Response(await attachment(), { headers: { "content-type": "image/png" } });
      if (parts[4] === "reactions" && user && typeof body?.emoji === "string") {
        const who = (comment.reactions[body.emoji] ??= []);
        comment.reactions[body.emoji] = method === "DELETE" ? who.filter((x) => x !== user.id) : [...new Set([...who, user.id])];
        if (!comment.reactions[body.emoji]!.length) delete comment.reactions[body.emoji];
      } else if (method === "PATCH") {
        comment.body = String(body.body ?? comment.body);
        comment.editedAt = Date.now();
      } else if (method === "DELETE") thread.comments = thread.comments.filter((c) => c !== comment);
      return json({ ok: true });
    }
    return json({ ok: true });
  }
  return json({ ok: true });
}

const realFetch = window.fetch.bind(window);

/** Installed once by the preview. */
export function installFakeApi() {
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), location.href);
    if (url.href.startsWith(ENDPOINT)) {
      const signal = init?.signal ?? request?.signal;
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (server.network === "offline") throw new TypeError("Failed to fetch");
      if (server.network === "pending") {
        // Stays loading until the widget gives up on it.
        await wait(2 ** 31 - 1, signal);
      }
      await wait(server.latency, signal);
      let body: unknown = null;
      if (typeof init?.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      return answer(url, method, body);
    }
    // Storybook's own files load as usual; anything else would be the network.
    if (url.origin === location.origin) return realFetch(input, init);
    console.warn(`Storybook blocked a network request to ${url.origin}`);
    return new Response(null, { status: 404 });
  };
}
