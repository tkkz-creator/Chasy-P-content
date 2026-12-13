import { describe, expect, it, beforeEach, vi } from "vitest";
import { clearSquareMemory } from "./lib/square";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Framer Motion's <AnimatePresence mode="wait"> only mounts the next child once
 * the exit animation completes, which never resolves without a real compositor.
 * Stubbing it lets these tests exercise our own state machine instead of
 * animation timing; the components are unchanged.
 */
vi.mock("framer-motion", async () => {
  const React = await import("react");
  // Cache one component per tag: returning a fresh component type on each
  // access would remount the subtree and invalidate DOM references.
  const cache = new Map<string, unknown>();
  const motion = new Proxy(
    {},
    {
      get: (_target, tag) => {
        if (typeof tag !== "string") return undefined;
        if (cache.has(tag)) return cache.get(tag);
        const component = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
          const {
            children,
            initial: _initial,
            animate: _animate,
            exit: _exit,
            transition: _transition,
            whileHover: _whileHover,
            whileTap: _whileTap,
            layout: _layout,
            layoutId: _layoutId,
            variants: _variants,
            ...rest
          } = props;
          return React.createElement(tag, { ...rest, ref }, children as React.ReactNode);
        });
        cache.set(tag, component);
        return component;
      },
    }
  );
  const AnimatePresence = ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  return { motion, AnimatePresence, useReducedMotion: () => false };
});

const { default: App } = await import("./App");
const { TERMS_VERSION } = await import("./lib/terms");

/**
 * Smoke tests: mount the real App and drive the first-run and Open Chat flows.
 * These catch render-time crashes and wiring mistakes that unit tests miss.
 */

let container: HTMLDivElement;
let root: Root;

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const findButton = (label: string): HTMLButtonElement | undefined =>
  Array.from(document.querySelectorAll("button")).find((button) =>
    (button.textContent ?? "").replace(/\s+/g, " ").trim().includes(label)
  );

const click = async (element: HTMLElement | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flush();
};

/**
 * React installs its own `value` setter on the instance, so bypass it through
 * the native prototype setter before dispatching, or React sees no change.
 */
const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const prototype =
    element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  descriptor?.set?.call(element, value);
};

const setInput = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    setNativeValue(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};

const setTextarea = async (input: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    setNativeValue(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};

/**
 * Toggles a checkbox with a synthetic click. `.click()` cannot be used here:
 * happy-dom's label activation toggles the input a second time, which React
 * then observes as "unchanged".
 */
const toggleCheckbox = async (input: HTMLInputElement) => {
  await act(async () => {
    input.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flush();
};

const createIdentity = async (nickname: string) => {
  await click(findButton("Set up Chasy P"));
  const nicknameInput = document.getElementById("nickname") as HTMLInputElement;
  await setInput(nicknameInput, nickname);
  await click(findButton("Continue"));
  expect(document.querySelector(".consent-list")).toBeTruthy();
  const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.consent-row input[type="checkbox"]'));
  expect(boxes).toHaveLength(4); // age, risk, availability, Terms
  for (const box of boxes) {
    await toggleCheckbox(box);
  }
  await click(findButton("Agree and enter"));
};

describe("Terms of Service gate", () => {
  it("blocks entry until the Terms are accepted", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();

    await click(findButton("Set up Chasy P"));
    expect(document.getElementById("nickname")).toBeTruthy();
    await setInput(document.getElementById("nickname") as HTMLInputElement, "tester");
    await click(findButton("Continue"));

    // Entry is impossible while the Terms box is unchecked.
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.consent-row input[type="checkbox"]'));
    for (const box of boxes.slice(0, 3)) {
      await toggleCheckbox(box);
    }
    expect(findButton("Agree and enter")?.disabled).toBe(true);

    await toggleCheckbox(boxes[3]!);
    expect(findButton("Agree and enter")?.disabled).toBe(false);
    await click(findButton("Agree and enter"));
    expect(document.querySelector(".app-shell")).toBeTruthy();

    const stored = JSON.parse(localStorage.getItem("chsyp-terms-v1")!);
    expect(stored.records).toHaveLength(1);
    expect(stored.records[0].termsVersion).toBe(TERMS_VERSION);
  });

  it("can be read from onboarding without leaving it", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await click(findButton("Set up Chasy P"));
    await setInput(document.getElementById("nickname") as HTMLInputElement, "reader");
    await click(findButton("Continue"));
    await click(findButton("Read the full"));
    expect(document.body.textContent).toContain("Open Chat is public");
    await click(findButton("Close"));
    expect(document.querySelector(".consent-list")).toBeTruthy();
    expect(document.querySelector(".terms-modal")).toBeNull();
  });

  it("records acceptance for each identity created in-app, without re-prompting", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");

    await click(document.querySelector(".identity-button") as HTMLElement);
    await click(findButton("New identity"));
    await setInput(document.getElementById("nickname") as HTMLInputElement, "second");
    const consent = document.querySelector<HTMLInputElement>(".mini-consent input")!;
    await toggleCheckbox(consent);
    await click(findButton("Create identity"));

    // The create dialog carries its own consent checkbox, so the new identity
    // is covered and is not interrupted by a second gate.
    expect(document.querySelector(".terms-modal")).toBeNull();
    const stored = JSON.parse(localStorage.getItem("chsyp-terms-v1")!);
    expect(stored.records).toHaveLength(2);
  });

  it("keeps a restored identity read-only until it accepts", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");

    // Simulate importing a backup from a device that predates the Terms.
    const backup = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    backup.accounts[0].nickname = "imported";
    localStorage.setItem("chsyp-local-v1", JSON.stringify(backup));
    localStorage.removeItem("chsyp-terms-v1");

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await flush();

    // The app opens behind a read-only lock instead of a blocking dialog.
    expect(document.querySelector(".app-shell.app-locked")).toBeTruthy();
    expect(document.body.textContent).toContain("read-only");
    expect(document.querySelector(".terms-modal")).toBeNull();

    await click(findButton("Read and accept"));
    expect(document.body.textContent).toContain("Open Chat is public");
    const consent = document.querySelector<HTMLInputElement>(".terms-consent input")!;
    await toggleCheckbox(consent);
    await click(findButton("Accept and continue"));

    expect(document.querySelector(".app-locked")).toBeNull();
    expect(document.querySelector(".terms-modal")).toBeNull();
  });
});

describe("Open Chat", () => {
  it("creates a room and shows an anonymous user1#NNNN handle", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");

    await click(findButton("Open"));
    await click(findButton("Create or join a room"));

    await setInput(document.getElementById("oc-name") as HTMLInputElement, "Night Room");
    await setTextarea(document.getElementById("oc-rules") as HTMLTextAreaElement, "Be kind.");
    await click(findButton("Create room as Owner"));

    expect(document.body.textContent).toContain("Night Room");
    expect(document.body.textContent).toContain("Room created.");
    expect(document.body.textContent).toContain("1/500 members");
    // Anonymous seat label lives in the composer placeholder, not in text.
    const composer = document.querySelector(".composer input") as HTMLInputElement;
    expect(composer.placeholder).toMatch(/^Message as user1#\d{4}$/);
  });

  it("removes a room from the list when the Owner deletes it", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await click(findButton("Open"));
    await click(findButton("Create or join a room"));
    await setInput(document.getElementById("oc-name") as HTMLInputElement, "Temporary");
    await click(findButton("Create room as Owner"));

    await click(document.querySelector('[aria-label="Room settings"]') as HTMLElement);
    await click(findButton("Delete room"));

    expect(document.body.textContent).toContain("No rooms yet");
    expect(document.querySelector(".conversation-row")).toBeNull();
  });

  it("masks banned words typed into the room", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await click(findButton("Open"));
    await click(findButton("Create or join a room"));
    await setInput(document.getElementById("oc-name") as HTMLInputElement, "Rules Room");
    await click(findButton("Create room as Owner"));

    // Ban a word through the room settings dialog.
    await click(document.querySelector('[aria-label="Room settings"]') as HTMLElement);
    await setInput(
      document.querySelector('.oc-word-input input') as HTMLInputElement,
      "spam"
    );
    await click(findButton("Add"));
    await click(findButton("Save room settings"));

    const composer = document.querySelector(".composer input") as HTMLInputElement;
    await setInput(composer, "buy spam now please");
    await click(document.querySelector('.send-button') as HTMLElement);

    const bodies = Array.from(document.querySelectorAll(".oc-message-body")).map((n) => n.textContent);
    expect(bodies).toContain("buy ***** now please");
  });

  it("renames a seat and keeps the tag, showing nickname#tag in the room", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await click(findButton("Open"));
    await click(findButton("Create or join a room"));
    await setInput(document.getElementById("oc-name") as HTMLInputElement, "Renamed Room");
    await click(findButton("Create room as Owner"));

    // The seat handle is shown in the composer placeholder, not in the DOM text.
    const composerInput = document.querySelector(".app-shell .composer input, .composer input") as HTMLInputElement;
    const before = composerInput.placeholder;
    const tag = before.match(/#(\d{4})$/)?.[1];
    expect(tag).toBeTruthy();

    await click(document.querySelector('[aria-label="Room settings"]') as HTMLElement);
    const nicknameInput = document.querySelector(".oc-nickname-card input") as HTMLInputElement;
    expect(nicknameInput).toBeTruthy();
    await setInput(nicknameInput, "yu_ki");
    // The live preview in the dialog already shows the new handle.
    expect(document.querySelector(".oc-handle-preview")?.textContent).toBe(`yu_ki#${tag}`);
    await click(findButton("Save"));

    // Renaming keeps the four-digit tag and updates the composer placeholder.
    expect((document.querySelector(".composer input") as HTMLInputElement).placeholder).toBe(
      `Message as yu_ki#${tag}`
    );

    // The new handle is sent with the next message, so the room shows it.
    await setInput(document.querySelector(".composer input") as HTMLInputElement, "hello room");
    await click(document.querySelector(".send-button") as HTMLElement);
    expect(document.body.textContent).toContain(`yu_ki#${tag}`);
  });

  it("rejects a nickname that is too short with an inline error", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await click(findButton("Open"));
    await click(findButton("Create or join a room"));
    await setInput(document.getElementById("oc-name") as HTMLInputElement, "Short Room");
    await click(findButton("Create room as Owner"));

    await click(document.querySelector('[aria-label="Room settings"]') as HTMLElement);
    await setInput(document.querySelector(".oc-nickname-card input") as HTMLInputElement, "ab");
    await click(findButton("Save"));
    expect(document.body.textContent).toContain("Use 3–12 letters, numbers, or underscore.");
    // The seat keeps its original handle.
    expect((document.querySelector(".composer input") as HTMLInputElement).placeholder).toMatch(
      /^Message as user1#\d{4}$/
    );
  });
});

describe("Public Square", () => {
  const seedFriend = () => {
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const me = stored.accounts[0];
    const now = Date.now();
    stored.friends[me.id] = [
      {
        id: "friend-1",
        peerId: "peer-1",
        nickname: "Yuki",
        bio: "",
        color: "#334455",
        createdAt: now,
        addedAt: now,
        relation: "active",
      },
    ];
    localStorage.setItem("chsyp-local-v1", JSON.stringify(stored));
    return me;
  };

  /**
   * A real reload: tear the old tree down and start from a *fresh* document, so
   * no module-level memory survives. Remounting in place would keep the square's
   * in-memory posts alive and hide the fact that they are never persisted.
   */
  const reopen = async () => {
    // `squareMemoryFor` lives in a module, so unmounting React is not a reload:
    // drop the runtime square to simulate the page being closed for real.
    clearSquareMemory();
    await act(async () => {
      root.unmount();
    });
    document.body.innerHTML = "";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await flush();
  };

  it("says the relay is paused when nothing is in front of the square", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await click(findButton("Square"));

    expect(document.body.textContent).toContain("Public Square");
    expect(document.body.textContent).toContain("Relaying");
    // No server and no settings screen is needed any more.
    expect(document.body.textContent).not.toContain("Supabase");
    expect(document.querySelector(".square-relay-config")).toBeFalsy();
  });

  it("posts to the feed without ever writing it to storage", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    const me = seedFriend();
    await reopen();
    await click(findButton("Square"));

    const composer = document.querySelector(".square-footer textarea") as HTMLTextAreaElement;
    await setTextarea(composer, "hello square");
    await click(document.querySelector(".square-footer .send-button") as HTMLElement);
    expect(document.body.textContent).toContain("hello square");

    // The square is memory-only: the post must not be in localStorage...
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    expect(stored.square[me.id].posts).toBeUndefined();
    // ...but the handle it posted under is kept, so it survives a reload.
    expect(stored.square[me.id].handle?.nickname).toBeTruthy();

    // A reload therefore loses the conversation, which is the point.
    await reopen();
    await click(findButton("Square"));
    expect(document.body.textContent).not.toContain("hello square");
  });

  it("shows a stable oldest-to-newest order in the feed", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    seedFriend();
    await reopen();
    await click(findButton("Square"));

    const composer = document.querySelector(".square-footer textarea") as HTMLTextAreaElement;
    for (const body of ["first", "second", "third"]) {
      await setTextarea(composer, body);
      await click(document.querySelector(".square-footer .send-button") as HTMLElement);
    }
    const bodies = Array.from(document.querySelectorAll(".square-feed .message-body")).map(
      (node) => node.textContent
    );
    expect(bodies).toEqual(["first", "second", "third"]);
  });

  it("replies to a post in the square", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    const me = seedFriend();
    await reopen();
    await click(findButton("Square"));

    await setTextarea(document.querySelector(".square-footer textarea") as HTMLTextAreaElement, "parent post");
    await click(document.querySelector(".square-footer .send-button") as HTMLElement);

    await click(document.querySelector('[aria-label="Reply"]') as HTMLElement);
    expect(document.querySelector(".composer-reply")).toBeTruthy();
    // One composer only: entering reply mode swaps the post field for the reply
    // field instead of adding a second one.
    expect(document.querySelectorAll(".square-footer textarea, .square-footer input")).toHaveLength(1);
    const replyInput = document.querySelector(".square-footer .composer input") as HTMLInputElement;
    await setInput(replyInput, "a reply");
    await click(document.querySelectorAll(".square-footer .send-button")[0] as HTMLElement);

    // The reply is threaded under its parent, quoting it, and stays in memory.
    expect(document.querySelector(".square-replies")?.textContent).toContain("a reply");
    expect(document.querySelector(".square-replies .reply-quote")).toBeFalsy();
    // The root stays in the feed and the reply is nested under it.
    expect(document.querySelector(".square-feed .square-thread-block .message-body")?.textContent)
      .toBe("parent post");
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    expect(stored.square[me.id].posts).toBeUndefined();
  });
});

describe("Replies", () => {
  /** Seeds one sent message in the direct chat so the row can be interacted with. */
  const seedDirectMessage = async () => {
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const me = stored.accounts[0];
    const friendId = "friend-1";
    const now = Date.now();
    stored.friends[me.id] = [
      {
        id: friendId,
        peerId: "peer-1",
        nickname: "Yuki",
        bio: "",
        color: "#334455",
        createdAt: now,
        addedAt: now,
        relation: "active",
      },
    ];
    stored.messages[me.id] = {
      [friendId]: [
        {
          id: "msg-1",
          chatId: friendId,
          senderId: friendId,
          senderName: "Yuki",
          text: "the original message",
          kind: "text",
          sentAt: now - 1000,
          status: "sent",
        },
      ],
    };
    localStorage.setItem("chsyp-local-v1", JSON.stringify(stored));

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await click(document.querySelector(".conversation-row") as HTMLElement);
  };

  it("quotes the parent and sends the reply with its snapshot", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await seedDirectMessage();

    const bubble = document.querySelector(".message-bubble") as HTMLElement;
    expect(bubble.textContent).toContain("the original message");

    // Right-click opens the action sheet (long-press does the same on touch).
    await act(async () => {
      bubble.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(document.body.textContent).toContain("Message actions");
    await click(findButton("Reply"));

    // The composer shows what is being quoted.
    expect(document.querySelector(".composer-reply")?.textContent).toContain("Yuki");
    expect(document.querySelector(".composer-reply")?.textContent).toContain("the original message");

    const composer = document.querySelector(".composer input") as HTMLInputElement;
    await setInput(composer, "answering you");
    await click(document.querySelector(".send-button") as HTMLElement);

    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const thread = stored.messages[stored.accounts[0].id]["friend-1"];
    const reply = thread.at(-1);
    expect(reply.text).toBe("answering you");
    expect(reply.replyTo).toBe("msg-1");
    expect(reply.replyPreview).toEqual({ senderName: "Yuki", text: "the original message" });
    // The quote is rendered inline, and the composer strip is gone again.
    expect(document.querySelector(".reply-quote")?.textContent).toContain("the original message");
    expect(document.querySelector(".composer-reply")).toBeNull();
  });

  it("cancels a pending reply", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await seedDirectMessage();

    const bubble = document.querySelector(".message-bubble") as HTMLElement;
    await act(async () => {
      bubble.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await flush();
    await click(findButton("Reply"));
    await click(document.querySelector('[aria-label="Cancel reply"]') as HTMLElement);
    expect(document.querySelector(".composer-reply")).toBeNull();

    await setInput(document.querySelector(".composer input") as HTMLInputElement, "plain");
    await click(document.querySelector(".send-button") as HTMLElement);
    const stored = JSON.parse(localStorage.getItem("chsyp-local-v1")!);
    const thread = stored.messages[stored.accounts[0].id]["friend-1"];
    expect(thread.at(-1).replyTo).toBeUndefined();
  });

  it("only offers Delete for your own messages", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("tester");
    await seedDirectMessage();

    const bubble = document.querySelector(".message-bubble") as HTMLElement;
    await act(async () => {
      bubble.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await flush();
    const labels = Array.from(document.querySelectorAll(".action-list strong")).map((n) => n.textContent);
    expect(labels).toContain("Reply");
    expect(labels).toContain("Copy");
    expect(labels).not.toContain("Delete");
  });
});

describe("Host page notification", () => {
  it("posts the tab title to the parent frame", async () => {
    const posted: any[] = [];
    const original = window.parent;
    // The test runner is not framed; stand in a same-window parent so the
    // cross-origin-safe postMessage path is exercised.
    Object.defineProperty(window, "parent", {
      configurable: true,
      get: () => ({ postMessage: (payload: unknown) => posted.push(payload) }),
    });
    try {
      await act(async () => {
        root.render(<App />);
      });
      await flush();
      const titles = posted.filter((item) => item?.type === "chasyp:title");
      expect(titles.length).toBeGreaterThan(0);
      expect(titles[0]).toMatchObject({ source: "chasyp" });
      expect(typeof titles[0].title).toBe("string");
      expect(titles[0].title.length).toBeGreaterThan(0);
      expect(typeof titles[0].unread).toBe("number");
      expect(titles[0].pending).toBe(false);
    } finally {
      Object.defineProperty(window, "parent", { configurable: true, get: () => original });
    }
  });
});

describe("Portrait screens", () => {
  /**
   * On a narrow (portrait) viewport the sidebar and the chat pane are swapped
   * with the `mobile-visible` class. Opening the square from the tab bar used to
   * set only the section, so the pane stayed `display: none` and the Plaza never
   * appeared on a phone.
   */
  it("reveals the Plaza pane after opening it from the tab bar", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("portrait");
    await click(findButton("Square"));

    const pane = document.querySelector(".chat-pane") as HTMLElement;
    expect(pane).toBeTruthy();
    expect(pane.className).toContain("mobile-visible");
    expect(pane.querySelector(".square-panel")).toBeTruthy();
    expect(pane.querySelector(".square-footer textarea")).toBeTruthy();
  });

  it("returns to the list when leaving the Plaza", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await createIdentity("portrait");
    await click(findButton("Square"));
    // The Plaza header carries its own back button on a narrow screen.
    const back = document.querySelector(".square-panel .mobile-back") as HTMLButtonElement;
    expect(back).toBeTruthy();
    await click(back);

    const pane = document.querySelector(".chat-pane") as HTMLElement;
    expect(pane.className).not.toContain("mobile-visible");
  });
});

describe("Terms of Service on first use", () => {
  it("can be opened and read from the onboarding consent step", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flush();
    await click(findButton("Set up Chasy P"));
    const nickname = document.getElementById("nickname") as HTMLInputElement;
    expect(nickname).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(nickname, "termsuser");
      nickname.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();
    await click(findButton("Continue"));
    await flush();

    const readLink = findButton("Read the full Terms of Service");
    expect(readLink, "the terms link should be on the consent step").toBeTruthy();
    await click(readLink);

    const dialog = document.querySelector(".terms-modal");
    expect(dialog, "the terms dialog should open").toBeTruthy();
    // The actual text has to be present, not just a heading.
    expect(dialog!.textContent).toContain("Terms of Service");
    expect(dialog!.textContent!.length).toBeGreaterThan(600);
  });
});
