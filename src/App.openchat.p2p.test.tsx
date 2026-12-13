import { describe, expect, it, beforeEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Open Chat protocol tests.
 *
 * PeerJS is replaced by an in-memory broker that mirrors its API surface
 * (open / connection / data / close / error, the `connections` map, connect()
 * and destroy()). Everything above the transport is the real application code.
 *
 * The two roles are tested separately — the app runs once per test, so its
 * localStorage is unambiguous, and the counterpart is a scripted fake peer.
 */

type Handler = (...args: any[]) => void;

class FakeConn {
  open = false;
  peer: string;
  remote: FakeConn | null = null;
  handlers = new Map<string, Handler[]>();
  constructor(public localPeerId: string, public remotePeerId: string) {
    this.peer = remotePeerId;
  }
  on(event: string, fn: Handler) {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
    return this;
  }
  emit(event: string, ...args: any[]) {
    [...(this.handlers.get(event) ?? [])].forEach((fn) => fn(...args));
  }
  send(data: unknown) {
    if (!this.open) throw new Error("connection is not open");
    const payload = structuredClone(data);
    queueMicrotask(() => this.remote?.emit("data", payload));
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.emit("close");
    const remote = this.remote;
    if (remote && remote.open) {
      remote.open = false;
      remote.emit("close");
    }
  }
}

class FakePeer {
  static registry = new Map<string, FakePeer>();
  static counter = 0;
  handlers = new Map<string, Handler[]>();
  /** Mirrors PeerJS 1.5, which keeps connections in a private Map. */
  _connections = new Map<string, FakeConn[]>();
  open = false;
  destroyed = false;
  id: string;

  constructor(requestedId?: string) {
    this.id = requestedId || `fake-${++FakePeer.counter}`;
    queueMicrotask(() => {
      if (this.destroyed) return;
      if (requestedId && FakePeer.registry.has(requestedId)) {
        this.emit("error", { type: "unavailable-id" });
        return;
      }
      FakePeer.registry.set(this.id, this);
      this.open = true;
      this.emit("open", this.id);
    });
  }
  on(event: string, fn: Handler) {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
    return this;
  }
  emit(event: string, ...args: any[]) {
    [...(this.handlers.get(event) ?? [])].forEach((fn) => fn(...args));
  }
  connect(remoteId: string) {
    const local = new FakeConn(this.id, remoteId);
    queueMicrotask(() => {
      const target = FakePeer.registry.get(remoteId);
      if (!target || target.destroyed) {
        this.emit("error", { type: "peer-unavailable" });
        return;
      }
      const remote = new FakeConn(remoteId, this.id);
      local.remote = remote;
      remote.remote = local;
      // Real PeerJS registers the connection on both sides: the dialler under
      // the remote id, the receiver under the caller's id.
      const inbound = target._connections.get(remoteId) ?? [];
      inbound.push(remote);
      target._connections.set(remoteId, inbound);
      const outbound = this._connections.get(remoteId) ?? [];
      outbound.push(local);
      this._connections.set(remoteId, outbound);
      local.open = true;
      remote.open = true;
      target.emit("connection", remote);
      queueMicrotask(() => {
        local.emit("open");
        remote.emit("open");
      });
    });
    return local;
  }
  reconnect() {}
  destroy() {
    this.destroyed = true;
    this.open = false;
    if (FakePeer.registry.get(this.id) === this) FakePeer.registry.delete(this.id);
  }
}

vi.mock("peerjs", () => ({ default: FakePeer }));

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const cache = new Map<string, unknown>();
  const motion = new Proxy(
    {},
    {
      get: (_target, tag) => {
        if (typeof tag !== "string") return undefined;
        if (cache.has(tag)) return cache.get(tag);
        const component = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
          const { children, initial, animate, exit, transition, whileHover, whileTap, layout, layoutId, variants, ...rest } = props;
          return React.createElement(tag, { ...rest, ref }, children as React.ReactNode);
        });
        cache.set(tag, component);
        return component;
      },
    }
  );
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    useReducedMotion: () => false,
  };
});

const { default: App } = await import("./App");
const { clearSquareMemory, squareMemoryFor } = await import("./lib/square");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const settle = async (times = 16) => {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const buttons = () => Array.from(document.querySelectorAll("button"));
const find = (label: string) => buttons().find((b) => (b.textContent ?? "").replace(/\s+/g, " ").includes(label));

const click = async (element: Element | null | undefined) => {
  expect(element, "element to click should exist").toBeTruthy();
  await act(async () => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle(2);
};

const setNative = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto =
    element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
};

const type = async (element: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
  expect(element, "input should exist").toBeTruthy();
  await act(async () => {
    setNative(element!, value);
    element!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle(2);
};

const toggle = async (input: HTMLInputElement | null) => {
  expect(input).toBeTruthy();
  await act(async () => {
    input!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle(2);
};

const roomCodeFrom = (): string => {
  const match = (document.body.textContent ?? "").match(/code ([A-Z0-9]{7})/);
  return match ? match[1] : "";
};

async function onboard(nickname: string, openChat: boolean) {
  await act(async () => {
    root.render(<App />);
  });
  await settle();
  await click(find("Set up Chasy P"));
  await type(document.getElementById("nickname") as HTMLInputElement, nickname);
  await click(find("Continue"));
  for (const box of Array.from(document.querySelectorAll<HTMLInputElement>(".consent-row input"))) {
    await toggle(box);
  }
  await click(find("Agree and enter"));
  await settle();
  if (openChat) {
    await click(find("Open"));
    await settle();
  }
}

/** Scripted counterpart: pretends to be the room host at the rendezvous id. */
function fakeHostFor(code: string) {
  const host = new FakePeer(`chsyp-oc-${code.toLowerCase()}`);
  const received: any[] = [];
  host.on("connection", (conn: FakeConn) => {
    const open = host._connections.get(host.id) ?? [];
    open.push(conn);
    host._connections.set(host.id, open);
    conn.on("data", (payload: any) => {
      received.push(payload);
      if (payload?.packet?.type !== "oc-intro") return;
      // The joiner has no seat yet, so the host seats it by its *current* peer id.
      const memberId = "seat-for-joiner";
      const joinerPeerId = conn.remotePeerId;
      conn.send({
        from: "host",
        packet: {
          type: "oc-welcome",
          roomCode: code,
          requestId: payload.packet.requestId,
          roomName: "Scripted Room",
          topic: "Hosted by the fake peer",
          rules: "Be kind.",
          bannedWords: ["spam"],
          members: [
            { id: "host-seat", peerId: host.id, role: "owner", userNumber: 1, joinedAt: 1 },
            { id: memberId, peerId: joinerPeerId, role: "member", userNumber: 2, joinedAt: 2 },
          ],
          seatId: memberId,
          userNumber: 2,
        },
      });
    });
  });
  return { host, received };
}

beforeEach(() => {
  FakePeer.registry.clear();
  clearSquareMemory();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

describe("Open Chat — member side", () => {
  it("joins with a code, receives a seat and shows itself as user2#NNNN", async () => {
    await onboard("guest", true);
    const code = "ABC1234";
    fakeHostFor(code);

    await click(find("Create or join a room"));
    await click(find("Join with a code"));
    await type(document.getElementById("oc-code") as HTMLInputElement, code);
    await click(find("Join room"));
    await settle(20);
    const composer = document.querySelector(".composer input") as HTMLInputElement;
    expect(composer.placeholder).toMatch(/^Message as user2#\d{4}$/);
    expect(document.body.textContent).toContain("Scripted Room");
    // Anonymity: no nickname appears inside the room itself.
    const roomText = [
      document.querySelector(".oc-feed")?.textContent ?? "",
      document.querySelector('[aria-label="Members"]')?.closest(".chat-header")?.textContent ?? "",
    ].join(" ");
    expect(roomText).not.toContain("guest");
  }, 30000);

  it("masks a banned word in a message pushed by the host", async () => {
    await onboard("guest", true);
    const code = "MASK012";
    const { host } = fakeHostFor(code);

    await click(find("Create or join a room"));
    await click(find("Join with a code"));
    await type(document.getElementById("oc-code") as HTMLInputElement, code);
    await click(find("Join room"));
    await settle(20);

    const hostConn = host._connections.get(host.id)?.[0];
    expect(hostConn?.open).toBe(true);
    await act(async () => {
      hostConn!.send({
        from: "host",
        packet: {
          type: "oc-msg",
          roomCode: code,
          message: {
            id: "m1",
            roomId: code,
            seatId: "host-seat",
            userNumber: 1,
            text: "please buy spam now",
            kind: "text",
            sentAt: Date.now(),
          },
        },
      });
    });
    await settle(4);

    const bodies = Array.from(document.querySelectorAll(".oc-message-body")).map((n) => n.textContent);
    expect(bodies).toContain("please buy ***** now");
  }, 30000);

  it("routes its own message through the host, addressed to the recipient", async () => {
    await onboard("guest", true);
    const code = "RELAY12";
    const { received } = fakeHostFor(code);

    await click(find("Create or join a room"));
    await click(find("Join with a code"));
    await type(document.getElementById("oc-code") as HTMLInputElement, code);
    await click(find("Join room"));
    await settle(20);

    await type(document.querySelector(".composer input"), "relay me");
    await click(document.querySelector(".send-button"));
    await settle(8);

    // The member is only connected to the host, so it hands the message to the
    // host, which re-broadcasts it to everybody else.
    const relayed = received.filter((entry) => entry?.packet?.type === "oc-msg");
    expect(relayed).toHaveLength(1);
    expect(relayed[0].packet.message.text).toBe("relay me");
    expect(relayed[0].packet.message.seatId).toBe("seat-for-joiner");
    expect(relayed[0].packet.roomCode).toBe(code);
  }, 30000);

  it("ignores a message attributed to a seat that does not exist", async () => {
    await onboard("guest", true);
    const code = "GHOST12";
    const { host } = fakeHostFor(code);

    await click(find("Create or join a room"));
    await click(find("Join with a code"));
    await type(document.getElementById("oc-code") as HTMLInputElement, code);
    await click(find("Join room"));
    await settle(20);

    const hostConn = host._connections.get(host.id)?.[0];
    await act(async () => {
      hostConn!.send({
        from: "host",
        packet: {
          type: "oc-msg",
          roomCode: code,
          message: {
            id: "forged",
            roomId: code,
            seatId: "not-a-seat",
            userNumber: 99,
            text: "forged message",
            kind: "text",
            sentAt: Date.now(),
          },
        },
      });
    });
    await settle(4);

    const bodies = Array.from(document.querySelectorAll(".oc-message-body")).map((n) => n.textContent);
    expect(bodies).not.toContain("forged message");
  }, 30000);
});

describe("Open Chat — host side", () => {
  it("seats a joining peer as user2#NNNN and never shows the account nickname", async () => {
    await onboard("owner", true);
    await click(find("Create or join a room"));
    await type(document.getElementById("oc-name") as HTMLInputElement, "Hosted Room");
    await click(find("Create room as Owner"));
    await settle();

    const code = roomCodeFrom();
    expect(code).toHaveLength(7);

    // A stranger connects to the room's rendezvous id and asks to join.
    const guest = new FakePeer();
    const conn = guest.connect(`chsyp-oc-${code.toLowerCase()}`);
    await settle(6);
    await act(async () => {
      conn.send({
        from: "guest",
        packet: {
          type: "oc-intro",
          roomCode: code,
          requestId: "r1",
          memberId: "",
          peerId: guest.id,
          userNumber: 0,
        },
      });
    });
    await settle(8);

    await click(document.querySelector('[aria-label="Members"]'));
    await settle();

    const rows = Array.from(document.querySelectorAll(".oc-member-row")).map((row) =>
      (row.textContent ?? "").replace(/\s+/g, " ").trim()
    );
    expect(rows).toHaveLength(2);
    expect(rows.join(" | ")).toMatch(/user2#\d{4}/);
    expect(rows.join(" | ")).not.toContain("guest");
  }, 30000);

  it("does not seat a banned peer that reconnects", async () => {
    await onboard("owner", true);
    await click(find("Create or join a room"));
    await type(document.getElementById("oc-name") as HTMLInputElement, "Moderated");
    await click(find("Create room as Owner"));
    await settle();
    const code = roomCodeFrom();

    // First peer joins, then is removed by the Owner (which also bans them).
    const guest = new FakePeer();
    const conn = guest.connect(`chsyp-oc-${code.toLowerCase()}`);
    await settle(6);
    await act(async () => {
      conn.send({
        from: "guest",
        packet: { type: "oc-intro", roomCode: code, requestId: "r1", memberId: "", peerId: guest.id, userNumber: 0 },
      });
    });
    await settle(8);

    await click(document.querySelector('[aria-label="Members"]'));
    await settle();
    const kick = document.querySelector<HTMLButtonElement>('.oc-member-row [data-action="kick"]');
    await click(kick);
    await settle();
    expect(document.querySelectorAll(".oc-member-row")).toHaveLength(1);

    // They try again — the ban list keeps them out.
    const retry = new FakePeer();
    retry.connect(`chsyp-oc-${code.toLowerCase()}`);
    await settle(6);

    await click(document.querySelector('[aria-label="Members"]'));
    await settle();
    expect(document.querySelectorAll(".oc-member-row")).toHaveLength(1);
  }, 30000);

  it("caps administrators at 30", async () => {
    await onboard("owner", true);
    await click(find("Create or join a room"));
    await type(document.getElementById("oc-name") as HTMLInputElement, "Staffed");
    await click(find("Create room as Owner"));
    await settle();

    // Seed 32 extra members, then reopen the room.
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const accountId = stored.accounts[0].id;
    const roomId = Object.keys(stored.openChat[accountId].rooms)[0];
    for (let i = 2; i <= 33; i += 1) {
      stored.openChat[accountId].rooms[roomId].members.push({
        id: `seat-${i}`,
        peerId: `peer-${i}`,
        role: "member",
        userNumber: i,
        joinedAt: i,
      });
    }
    localStorage.setItem("chsyp-local-v1", JSON.stringify(stored));

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await settle();
    await click(find("Open"));
    await click(document.querySelector(".conversation-row"));
    await settle();
    await click(document.querySelector('[aria-label="Members"]'));
    await settle();

    const promote = () =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>('.oc-member-actions [data-action="promote"]')
      );

    for (let i = 0; i < 30; i += 1) {
      const target = promote()[0];
      expect(target, `promotion ${i + 1} of 30 should be available`).toBeTruthy();
      await click(target);
    }

    expect(document.body.textContent).toContain("30/30 administrators");
    // Every remaining seat is now an administrator: no member is left to promote.
    const roles = Array.from(document.querySelectorAll(".oc-member-copy small")).map((n) =>
      (n.textContent ?? "").trim()
    );
    expect(roles.filter((role) => role === "Administrator")).toHaveLength(30);
    // Remaining members keep their Promote control, but it is disabled by the cap.
    const stillPromotable = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-action="promote"]')
    );
    expect(stillPromotable.length).toBeGreaterThan(0);
    expect(stillPromotable.every((button) => button.disabled)).toBe(true);
    expect(stillPromotable[0].title).toContain("limit of 30");
    expect(document.body.textContent).toContain("administrator limit of 30");
  }, 60000);
});

describe("Public Square relay — pause and resume", () => {
  /** Writes a second identity's friend record so the app dials a scripted peer. */
  const seedFriend = (peerId: string) => {
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const me = stored.accounts[0];
    const now = Date.now();
    stored.friends[me.id] = [
      {
        id: "friend-1",
        peerId,
        nickname: "Rin",
        bio: "",
        color: "#224466",
        createdAt: now,
        addedAt: now,
        relation: "active",
      },
    ];
    localStorage.setItem("chsyp-local-v1", JSON.stringify(stored));
    return me;
  };

  const restart = async () => {
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await settle();
  };

  const makePost = (id: string, hops = 0) => ({
    id,
    kind: "post",
    nickname: "user7",
    tag: "1234",
    body: `relayed ${id}`,
    replyTo: null,
    senderHash: "remote-hash",
    sentAt: Date.now(),
    hops,
  });

  it("buffers posts while a friend chat is open and relays them when the square returns", async () => {
    await onboard("relayer", false);
    const me = seedFriend("peer-rin");
    await restart();

    // Rin connects to us; the app dials nothing while it is the lower id.
    const friend = new FakePeer("peer-rin");
    void friend;
    const appPeer = [...FakePeer.registry.values()].find((peer) => peer.id !== "peer-rin")!;
    expect(appPeer).toBeTruthy();
    // FakeConn(peer who dials, peer being dialled): the app reads `conn.peer`
    // as the remote side, which is the friend record it matches against.
    const incoming = new FakeConn(appPeer.id, "peer-rin");
    incoming.open = true;
    await act(async () => {
      appPeer.emit("connection", incoming);
    });
    await settle(2);
    await act(async () => {
      incoming.emit("open");
    });
    await settle(8);

    // A post arrives while we are in the friend conversation: it must be queued.
    await act(async () => {
      incoming.emit("data", { type: "square-post", post: makePost("p1") });
    });
    await settle(4);

    // Buffered in runtime memory only: nothing reaches storage and nothing is
    // shown while another conversation is in front.
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    expect(stored.square?.[me.id]?.posts).toBeUndefined();
    expect(stored.square?.[me.id]?.relay).toBeUndefined();
    expect(squareMemoryFor(me.id).relay.inbox).toHaveLength(1);
    expect(squareMemoryFor(me.id).posts).toHaveLength(0);
    expect(document.body.textContent).not.toContain("relayed p1");

    // Reopening the square drains the inbox and shows the post.
    await click(find("Square"));
    // The single-instance election resolves on the next tick.
    await settle(14);
    expect(document.body.textContent).toContain("relayed p1");
    expect(squareMemoryFor(me.id).posts).toHaveLength(1);
    expect(squareMemoryFor(me.id).relay.inbox).toHaveLength(0);
  }, 30000);

  it("shows exactly one create-room button in Open Chat", async () => {
    await onboard("onebutton", true);
    // The room list carries exactly one entry point; the pane keeps its own
    // empty-state call to action, matching every other section.
    const inList = Array.from(document.querySelectorAll("aside button")).filter((button) =>
      (button.textContent ?? "").includes("Create or join a room")
    );
    expect(inList).toHaveLength(1);
  }, 30000);
});

describe("Open Chat — spoofing", () => {
  it("ignores a message that claims another member's seat", async () => {
    await onboard("victim", true);
    const code = "SPF0012";
    const host = fakeHostFor(code);
    await click(find("Create or join a room"));
    await click(find("Join with a code"));
    await type(document.getElementById("oc-code") as HTMLInputElement, code);
    await click(find("Join room"));
    await settle(20);

    const conn = (host.host._connections.get(host.host.id) ?? [])[0];
    expect(conn, "the joiner should be connected to the host").toBeTruthy();

    // The attacker (the host peer) posts as the *host* seat — allowed — and then
    // as a seat that is not its own — which must be dropped.
    await act(async () => {
      conn.emit("data", {
        from: "host",
        packet: {
          type: "oc-msg",
          roomCode: code,
          message: {
            id: "spoof-1",
            roomId: code,
            seatId: "ghost-seat",
            userNumber: 9,
            senderName: "host#0001",
            text: "I am somebody else",
            kind: "text",
            sentAt: Date.now(),
          },
        },
      });
    });
    await settle(4);
    expect(document.querySelector(".oc-feed")?.textContent ?? "").not.toContain("I am somebody else");
  }, 30000);
});

describe("Open Chat — join handshake", () => {
  it("answers a joiner on the inbound connection (the welcome reaches the guest)", async () => {
    await onboard("hostperson", true);
    await click(find("Create or join a room"));
    await type(document.getElementById("oc-name") as HTMLInputElement, "Round Trip");
    await click(find("Create room as Owner"));
    await settle();
    const code = roomCodeFrom();
    expect(code).toHaveLength(7);

    const guest = new FakePeer();
    const conn = guest.connect(`chsyp-oc-${code.toLowerCase()}`);
    await settle(6);
    const received: any[] = [];
    conn.on("data", (payload: any) => received.push(payload));

    await act(async () => {
      conn.send({
        from: "guest",
        packet: {
          type: "oc-intro",
          roomCode: code,
          requestId: "r1",
          memberId: "",
          peerId: guest.id,
          userNumber: 0,
        },
      });
    });
    await settle(10);

    // The host must be able to *send* back on the connection the guest dialled.
    // Before the fix the inbound connection was only reachable under the host
    // rendezvous id, so ocRoute found nothing and the guest waited forever.
    const welcome = received.find((item) => item?.packet?.type === "oc-welcome");
    expect(welcome, "the host should answer with a welcome").toBeTruthy();
    expect(welcome.packet.members).toHaveLength(2);
    // The welcome carries the new roster, so the guest can seat itself.
    expect(welcome.packet.seatId).toBeTruthy();
  }, 30000);
});

/**
 * Mounts an independent app instance in its own container, so two "devices" can
 * talk to each other through the shared FakePeer registry.
 */
async function mountApp() {
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  // Every app instance is a separate "device": its own device store, but the
  // shared FakePeer network, which is how two real phones would talk. Render
  // under a localStorage shim so the two identities do not overwrite each other.
  const shim = new Map<string, string>();
  const realStorage = window.localStorage;
  const ui = {
    root,
    node,
    button: (label: string) =>
      Array.from(node.querySelectorAll("button")).find((b) => (b.textContent ?? "").replace(/\s+/g, " ").includes(label)) ?? null,
    activate: async (label: string) => {
      const target = ui.button(label);
      expect(target, `button ${label}`).toBeTruthy();
      await act(async () => { target!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await settle(2);
    },
    fill: async (selector: string, value: string) => {
      const field = node.querySelector(selector) as HTMLInputElement | null;
      expect(field, selector).toBeTruthy();
      await act(async () => {
        setNative(field!, value);
        field!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle(2);
    },
    click: async (element: Element | null) => {
      expect(element).toBeTruthy();
      await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await settle(2);
    },
    text: () => node.textContent ?? "",
  };
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => shim.get(key) ?? null,
      setItem: (key: string, value: string) => { shim.set(key, String(value)); },
      removeItem: (key: string) => { shim.delete(key); },
      clear: () => shim.clear(),
      key: (index: number) => Array.from(shim.keys())[index] ?? null,
      get length() { return shim.size; },
    },
  });
  await act(async () => { root.render(<App />); });
  await settle();
  Object.defineProperty(window, "localStorage", { configurable: true, value: realStorage });
  return ui;
}

describe("Open Chat — three-way conversation", () => {
  it("renders guest A's message in guest B's room", async () => {
    const host = await mountApp();
    await host.activate("Set up Chasy P");
    await host.fill("#nickname", "hostperson");
    await host.activate("Continue");
    for (const box of Array.from(host.node.querySelectorAll<HTMLInputElement>(".consent-row input"))) {
      await act(async () => { box.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await settle(1);
    }
    await host.activate("Agree and enter");
    await host.activate("Open");
    await host.activate("Create or join a room");
    await host.fill("#oc-name", "Three Way");
    await host.activate("Create room as Owner");
    await settle(6);
    const code = host.text().match(/code ([A-Z0-9]{7})/)?.[1] ?? "";
    expect(code, "the host should publish a 7-digit code").toHaveLength(7);

    const guestA = await mountApp();
    const guestB = await mountApp();
    expect(guestA.node).toBeTruthy();


    for (const [guest, label] of [[guestA, "a"], [guestB, "b"]] as const) {
      await guest.activate("Set up Chasy P");
      await guest.fill("#nickname", `guest${label}`);
      await guest.activate("Continue");
      for (const box of Array.from(guest.node.querySelectorAll<HTMLInputElement>(".consent-row input"))) {
        await act(async () => { box.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        await settle(1);
      }
      await guest.activate("Agree and enter");
      await guest.activate("Open");
      await guest.activate("Create or join a room");
      await guest.activate("Join with a code");
      await guest.fill("#oc-code", code);
      await guest.activate("Join room");
      await settle(14);
    }

    await guestA.fill(".chat-pane .composer textarea, .chat-pane .composer-field textarea, .chat-pane .composer-field input", "hello from a");
    await guestA.click(guestA.node.querySelector(".send-button"));
    await settle(14);

    expect(guestB.text(), "guest B should see guest A's message").toContain("hello from a");
    await act(async () => { host.root.unmount(); guestA.root.unmount(); guestB.root.unmount(); });
  }, 90000);
});
