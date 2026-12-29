"use client";

import { initialiseX3DH } from "@/lib/x3dh";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

type Message = {
  id: string;
  text: string;
  time: string;
  sentByMe: boolean;
};

type Chat = {
  id: number;
  name: string;
  initials: string;
  color: string;
  status: string;
  lastMessage: string;
  time: string;
  unread: number;
  messages: Message[];
};

type ServerMessage = {
  type: "message";
  chatId: number;
  id: string;
  text: string;
  time: string;
};

type ContextMenu =
  | {
      type: "message";
      chatId: number;
      messageId: string;
      x: number;
      y: number;
    }
  | {
      type: "chat";
      chatId: number;
      x: number;
      y: number;
    }
  | null;

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

const initialChats: Chat[] = [
  {
    id: 1,
    name: "Johanna Ibe",
    initials: "JI",
    color: "bg-purple-100 text-purple-700",
    status: "Online",
    lastMessage: "See you tomorrow!",
    time: "09:42",
    unread: 2,
    messages: [
      { id: "1-1", text: "Hey! How are you?", time: "09:30", sentByMe: false },
      {
        id: "1-2",
        text: "I'm good, how about you?",
        time: "09:32",
        sentByMe: true,
      },
      {
        id: "1-3",
        text: "Doing great! Are we still meeting tomorrow?",
        time: "09:38",
        sentByMe: false,
      },
      {
        id: "1-4",
        text: "Of course! See you tomorrow!",
        time: "09:42",
        sentByMe: false,
      },
    ],
  },
  {
    id: 2,
    name: "Natalie Morcos",
    initials: "NM",
    color: "bg-blue-100 text-blue-700",
    status: "Last seen recently",
    lastMessage: "Thanks for your help.",
    time: "Yesterday",
    unread: 0,
    messages: [
      {
        id: "2-1",
        text: "Could you help me with the project?",
        time: "14:20",
        sentByMe: false,
      },
      {
        id: "2-2",
        text: "Sure, send me the details.",
        time: "14:25",
        sentByMe: true,
      },
      {
        id: "2-3",
        text: "Thanks for your help.",
        time: "14:40",
        sentByMe: false,
      },
    ],
  },
  {
    id: 3,
    name: "David Balaguer",
    initials: "DB",
    color: "bg-pink-100 text-pink-700",
    status: "Online",
    lastMessage: "That sounds amazing!",
    time: "Yesterday",
    unread: 0,
    messages: [
      {
        id: "3-1",
        text: "I have some exciting news!",
        time: "18:10",
        sentByMe: false,
      },
      { id: "3-2", text: "Tell me!", time: "18:12", sentByMe: true },
      {
        id: "3-3",
        text: "That sounds amazing!",
        time: "18:15",
        sentByMe: false,
      },
    ],
  },
  {
    id: 4,
    name: "Noreen Stiebitz",
    initials: "NS",
    color: "bg-green-100 text-green-700",
    status: "Online",
    lastMessage: "Thanks",
    time: "Yesterday",
    unread: 0,
    messages: [
      {
        id: "3-1",
        text: "Hi",
        time: "18:10",
        sentByMe: false,
      },
      { id: "3-2", text: "you look pretty", time: "18:12", sentByMe: true },
      {
        id: "3-3",
        text: "Thanks",
        time: "18:15",
        sentByMe: false,
      },
    ],
  },
  {
    id: 5,
    name: "Allan Morcos",
    initials: "AM",
    color: "bg-amber-100 text-amber-700",
    status: "Last seen recently",
    lastMessage: "Let's catch up soon.",
    time: "Monday",
    unread: 0,
    messages: [
      { id: "4-1", text: "It's been a while!", time: "11:05", sentByMe: false },
      {
        id: "4-2",
        text: "Definitely. Let's catch up soon.",
        time: "11:12",
        sentByMe: true,
      },
    ],
  },
];

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const SECRET_KEY = "JotalkTemporaryKey12345678901234";

async function encryptMessage(text: string) {
  const encoder = new TextEncoder();

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET_KEY),
    "AES-GCM",
    false,
    ["encrypt"],
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    keyMaterial,
    encoder.encode(text),
  );

  return {
    encryptedText: btoa(String.fromCharCode(...new Uint8Array(encrypted))),
    iv: btoa(String.fromCharCode(...iv)),
  };
}

async function decryptMessage(encryptedText: string, iv: string) {
  const encoder = new TextEncoder();

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET_KEY),
    "AES-GCM",
    false,
    ["decrypt"],
  );

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: Uint8Array.from(atob(iv), (c) => c.charCodeAt(0)),
    },
    keyMaterial,
    Uint8Array.from(atob(encryptedText), (c) => c.charCodeAt(0)),
  );

  return new TextDecoder().decode(decrypted);
}

export default function Home() {
  const [chats, setChats] = useState(initialChats);
  const [showDemoChats, setShowDemoChats] = useState(false);
  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenu>(null);
  const [currentUser, setCurrentUser] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");
  const [email, setEmail] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authError, setAuthError] = useState("");
  const [authPending, setAuthPending] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [authSuccess, setAuthSuccess] = useState("");

  const [verificationRequired, setVerificationRequired] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const activeChatIdRef = useRef<number | null>(activeChatId);
  const searchRef = useRef("");

  const activeChat = chats.find((chat) => chat.id === activeChatId);
  activeChatIdRef.current = activeChatId;

  useEffect(() => {
    let cancelled = false;

    async function checkSession() {
      try {
        const response = await fetch(`${API_URL}/api/me`, {
          credentials: "include",
        });

        if (!response.ok) return;

        const data = await response.json();

        if (!data.success || !data.user?.id || !data.user?.username) {
          return;
        }

        try {
          await initialiseX3DH(data.user.id);
          console.log("X3DH keys initialized successfully.");
        } catch (error) {
          console.error("X3DH initialization failed:", error);
        }

        if (cancelled) return;

        setCurrentUser(data.user.username);
        setCurrentUserId(data.user.id);
      } catch (error) {
        console.error("Could not check login session:", error);
      } finally {
        if (!cancelled) {
          setAuthChecked(true);
        }
      }
    }

    checkSession();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;

    const socketUrl =
      process.env.NEXT_PUBLIC_WS_URL || `ws://${window.location.hostname}:3001`;

    const socket = new WebSocket(socketUrl);

    socketRef.current = socket;

    socket.onopen = () => {
      console.log("Connected to the Jotalk backend!");
    };

    socket.onmessage = async (event) => {
      try {
        const incoming = JSON.parse(event.data);

        // Handle username search results
        if (incoming.type === "search") {
          console.log("Search response:", incoming);

          if (
            incoming.success &&
            Array.isArray(incoming.users) &&
            incoming.query === searchRef.current
          ) {
            setSearchResults(incoming.users);
          } else if (!incoming.success) {
            console.error("Search failed:", incoming.error);
          }

          return;
        }

        if (
          incoming.type !== "message" ||
          typeof incoming.from !== "string" ||
          typeof incoming.text !== "string" ||
          typeof incoming.iv !== "string" ||
          typeof incoming.id !== "string" ||
          typeof incoming.time !== "string"
        ) {
          return;
        }

        const decryptedText = await decryptMessage(incoming.text, incoming.iv);

        const receivedMessage: Message = {
          id: incoming.id,
          text: decryptedText,
          time: incoming.time,
          sentByMe: false,
        };

        const sender = incoming.from as string;

        setChats((previousChats) => {
          const existing = previousChats.find(
            (chat) => chat.name.toLowerCase() === sender.toLowerCase(),
          );

          const isActive = existing
            ? activeChatIdRef.current === existing.id
            : false;

          const updatedChat: Chat = existing
            ? {
                ...existing,
                messages: [...existing.messages, receivedMessage],
                lastMessage: decryptedText,
                time: incoming.time,
                unread: isActive ? existing.unread : existing.unread + 1,
              }
            : {
                id: Date.now(),
                name: sender,
                initials: sender.charAt(0).toUpperCase(),
                color: "bg-indigo-100 text-indigo-700",
                status: "Online",
                lastMessage: decryptedText,
                time: incoming.time,
                unread: 1,
                messages: [receivedMessage],
              };

          return [
            updatedChat,
            ...previousChats.filter((chat) => chat.id !== updatedChat.id),
          ];
        });
      } catch (error) {
        console.error("Could not process incoming message:", error);
      }
    };

    socket.onclose = () => {
      console.log("Disconnected from the Jotalk backend.");
    };

    socket.onerror = (error) => {
      console.error("WebSocket connection error:", error);
    };

    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [currentUser]);

  const demoChatIds = [1, 2, 3, 4, 5];

  const filteredChats = chats.filter((chat) => {
    const isDemoChat = demoChatIds.includes(chat.id);

    return (
      (showDemoChats || !isDemoChat) &&
      chat.name.toLowerCase().includes(search.toLowerCase())
    );
  });

  useEffect(() => {
    function handleDemoShortcut(event: globalThis.KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();

        setShowDemoChats((previous) => {
          const next = !previous;

          // If hiding demo chats, close the active demo conversation
          if (!next && activeChatIdRef.current !== null) {
            if ([1, 2, 3, 4, 5].includes(activeChatIdRef.current)) {
              setActiveChatId(null);
              setMobileChatOpen(false);
            }
          }

          return next;
        });
      }
    }

    window.addEventListener("keydown", handleDemoShortcut);

    return () => {
      window.removeEventListener("keydown", handleDemoShortcut);
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) return;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [contextMenu]);

  // Auto-scroll to the newest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeChatId, activeChat?.messages.length]);

  // Auto-grow the textarea with its content
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  function startConversation(username: string) {
    // Check whether a conversation with this person already exists
    const existingChat = chats.find(
      (chat) => chat.name.toLowerCase() === username.toLowerCase(),
    );

    // Clear the search field and its results
    setSearch("");
    searchRef.current = "";
    setSearchResults([]);

    if (existingChat) {
      selectChat(existingChat.id);
      return;
    }

    // Create a new conversation
    const newChat: Chat = {
      id: Date.now(),
      name: username,
      initials: username.charAt(0).toUpperCase(),
      color: "bg-indigo-100 text-indigo-700",
      status: "Online",
      lastMessage: "No messages yet.",
      time: "",
      unread: 0,
      messages: [],
    };

    setChats((previousChats) => [newChat, ...previousChats]);
    setActiveChatId(newChat.id);
    setMobileChatOpen(true);
  }

  function selectChat(chatId: number) {
    setActiveChatId(chatId);
    setMobileChatOpen(true);
    // Clear unread badge when the chat is opened
    setChats((previousChats) =>
      previousChats.map((chat) =>
        chat.id === chatId && chat.unread > 0 ? { ...chat, unread: 0 } : chat,
      ),
    );
  }

  function deleteMessage(chatId: number, messageId: string) {
    setChats((previousChats) =>
      previousChats.map((chat) => {
        if (chat.id !== chatId) return chat;

        const updatedMessages = chat.messages.filter(
          (message) => message.id !== messageId,
        );

        const messageToDelete = chat.messages.find(
          (message) => message.id === messageId,
        );

        if (!messageToDelete?.sentByMe) return chat;

        const latestMessage = updatedMessages[updatedMessages.length - 1];

        return {
          ...chat,
          messages: updatedMessages,
          lastMessage: latestMessage?.text ?? "No messages yet.",
          time: latestMessage?.time ?? "",
        };
      }),
    );
  }

  function deleteChat(chatId: number) {
    const chatToDelete = chats.find((chat) => chat.id === chatId);

    if (!chatToDelete) return;

    const confirmed = window.confirm(
      `Are you sure you want to delete your conversation with ${chatToDelete.name}?`,
    );

    if (!confirmed) return;

    const remainingChats = chats.filter((chat) => chat.id !== chatId);

    setChats(remainingChats);

    if (activeChatId === chatId) {
      setActiveChatId(remainingChats[0]?.id ?? null);
      setMobileChatOpen(false);
      setSearch("");
    }
  }

  async function sendMessage() {
    const text = draft.trim();

    if (!text || !activeChat) return;

    const socket = socketRef.current;

    if (!socket || socket.readyState !== WebSocket.OPEN) {
      alert("Not connected to the server. Please try again.");
      return;
    }

    try {
      const time = formatTime(new Date());

      // Encrypt the message before sending it
      const { encryptedText, iv } = await encryptMessage(text);

      const newMessage: Message = {
        id: createId(),
        text,
        time,
        sentByMe: true,
      };

      // Send the encrypted message to the backend
      socket.send(
        JSON.stringify({
          type: "message",
          to: activeChat.name,
          id: newMessage.id,
          text: encryptedText,
          iv,
          time: newMessage.time,
        }),
      );

      // Display the original message on our own device
      setChats((previousChats) => {
        const updatedChats = previousChats.map((chat) =>
          chat.id === activeChat.id
            ? {
                ...chat,
                messages: [...chat.messages, newMessage],
                lastMessage: text,
                time,
              }
            : chat,
        );

        const updatedChat = updatedChats.find(
          (chat) => chat.id === activeChat.id,
        );

        if (!updatedChat) return updatedChats;

        return [
          updatedChat,
          ...updatedChats.filter((chat) => chat.id !== activeChat.id),
        ];
      });

      setDraft("");
    } catch (error) {
      console.error("Message encryption failed:", error);
      alert("Could not encrypt the message.");
    }
  }

  async function authenticateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setAuthError("");
    setAuthSuccess("");
    setAuthPending(true);

    try {
      const endpoint = authMode === "login" ? "/api/login" : "/api/register";

      const body =
        authMode === "login"
          ? { email, password }
          : { username: usernameInput, email, password };

      const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        setAuthError(data.error || "Something went wrong. Please try again.");
        return;
      }

      if (authMode === "login") {
        const meResponse = await fetch(`${API_URL}/api/me`, {
          credentials: "include",
        });

        const meData = await meResponse.json();

        if (!meResponse.ok || !meData.success || !meData.user?.id) {
          throw new Error("Could not retrieve your account information.");
        }

        try {
          await initialiseX3DH(meData.user.id);
          console.log("X3DH keys initialized successfully.");
        } catch (error) {
          console.error("X3DH initialization failed:", error);
        }

        setCurrentUser(meData.user.username);
        setCurrentUserId(meData.user.id);
        setPassword("");
      } else {
        setVerificationRequired(true);
        setPassword("");
        setVerificationCode("");
        setAuthSuccess("A verification code has been sent to your email.");
      }
    } catch (error) {
      console.error("Authentication error:", error);
      setAuthError("Could not connect to the server. Please try again.");
    } finally {
      setAuthPending(false);
    }
  }

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setAuthError("");
    setAuthSuccess("");
    setAuthPending(true);

    try {
      const response = await fetch(`${API_URL}/api/verify-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({
          email,
          code: verificationCode,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        setAuthError(data.error || "Verification failed. Please try again.");
        return;
      }

      setVerificationRequired(false);
      setVerificationCode("");
      setUsernameInput("");
      setPassword("");
      setAuthMode("login");
      setAuthSuccess(
        "Email verified! Your account has been created. Please log in.",
      );
    } catch (error) {
      console.error("Email verification error:", error);
      setAuthError("Could not connect to the server. Please try again.");
    } finally {
      setAuthPending(false);
    }
  }

  async function logoutUser() {
    try {
      const response = await fetch(`${API_URL}/api/logout`, {
        method: "POST",
        credentials: "include",
      });

      if (!response.ok) {
        throw new Error("Logout failed.");
      }

      setCurrentUser("");
      setCurrentUserId("");
      setActiveChatId(null);
      setMobileChatOpen(false);
      setSearch("");
      setSearchResults([]);
      setPassword("");
    } catch (error) {
      console.error("Logout error:", error);
      alert("Could not log out. Please try again.");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendMessage();
  }

  // Enter sends; Shift+Enter and Alt+Enter insert a new line
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) {
      return;
    }

    // Modified Enter keys insert a newline
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
      event.preventDefault();

      const textarea = event.currentTarget;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;

      // Insert a newline at the cursor (or replace selected text)
      textarea.setRangeText("\n", start, end, "end");

      // Update React state to match the textarea
      setDraft(textarea.value);
      return;
    }

    // Only ordinary Enter sends the message
    event.preventDefault();
    sendMessage();
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-gray-500">Loading Jotalk...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-lg">
          <div className="mb-8 text-center">
            <h1 className="text-3xl font-bold text-gray-900">
              Welcome to Jotalk
            </h1>
            <p className="mt-2 text-gray-500">
              Your conversations. Your privacy.
            </p>
          </div>

          {verificationRequired ? (
            <form onSubmit={verifyEmail} className="space-y-5">
              <div className="text-center">
                <div className="mb-4 text-4xl">✉️</div>
                <h2 className="text-xl font-semibold text-gray-900">
                  Verify your email
                </h2>
                <p className="mt-2 text-sm text-gray-500">
                  We sent a six-digit verification code to
                </p>
                <p className="mt-1 font-medium text-gray-800">{email}</p>
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Verification code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={verificationCode}
                  onChange={(e) =>
                    setVerificationCode(
                      e.target.value.replace(/\D/g, "").slice(0, 6),
                    )
                  }
                  required
                  minLength={6}
                  maxLength={6}
                  pattern="[0-9]{6}"
                  className="w-full rounded-lg border border-gray-300 px-4 py-3 text-center text-2xl tracking-[0.5em] outline-none focus:border-indigo-500"
                  placeholder="000000"
                />
              </div>

              {authError && <p className="text-sm text-red-600">{authError}</p>}

              <button
                type="submit"
                disabled={authPending || verificationCode.length !== 6}
                className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {authPending ? "Verifying..." : "Verify email"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setVerificationRequired(false);
                  setVerificationCode("");
                  setAuthError("");
                  setAuthSuccess("");
                  setAuthMode("register");
                }}
                className="w-full text-sm font-medium text-indigo-600 hover:text-indigo-700"
              >
                Back to registration
              </button>
            </form>
          ) : (
            <form onSubmit={authenticateUser} className="space-y-5">
              {authMode === "register" && (
                <div>
                  <label className="mb-2 block text-sm font-medium text-gray-700">
                    Username
                  </label>
                  <input
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    required
                    minLength={3}
                    maxLength={30}
                    autoComplete="username"
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-indigo-500"
                    placeholder="Choose a username"
                  />
                </div>
              )}

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-indigo-500"
                  placeholder="you@example.com"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={
                      authMode === "login" ? "current-password" : "new-password"
                    }
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 pr-20 outline-none focus:border-indigo-500"
                    placeholder="Enter your password"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((previous) => !previous)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {authError && <p className="text-sm text-red-600">{authError}</p>}

              {authSuccess && (
                <p className="text-sm text-green-600">{authSuccess}</p>
              )}

              <button
                type="submit"
                disabled={authPending}
                className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {authPending
                  ? "Please wait..."
                  : authMode === "login"
                    ? "Login"
                    : "Create account"}
              </button>
            </form>
          )}

          {!verificationRequired && (
            <p className="mt-6 text-center text-sm text-gray-600">
              {authMode === "login"
                ? "Don't have an account?"
                : "Already have an account?"}{" "}
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === "login" ? "register" : "login");
                  setAuthError("");
                  setAuthSuccess("");
                }}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                {authMode === "login" ? "Register" : "Login"}
              </button>
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <main className="flex h-dvh w-full items-center justify-center overflow-hidden bg-[#eef1f7] p-0 text-slate-800">
      <div className="flex h-full w-full max-w-none overflow-hidden rounded-none border-0 bg-white shadow-none">
        {/* Sidebar: full width on mobile (hidden while a chat is open), fixed width on md+ */}
        <aside
          className={`${
            mobileChatOpen ? "hidden" : "flex"
          } w-full flex-col border-r border-slate-200 bg-white md:flex md:max-w-sm`}
        >
          {/* Brand */}
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-xl font-bold text-white">
                J
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  JoTalk
                </h1>
                <p className="text-xs text-slate-400">
                  Your conversations. Your privacy.
                </p>
              </div>
            </div>
            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700">
              Prototype
            </span>
          </div>

          {/* Search */}
          <div className="px-5 py-5">
            <div className="flex items-center gap-3 rounded-xl bg-slate-100 px-4 py-3">
              <span aria-hidden="true" className="text-slate-400">
                ⌕
              </span>
              <input
                type="text"
                aria-label="Search conversations"
                placeholder="Search conversations..."
                value={search}
                onChange={(event) => {
                  const query = event.target.value;
                  setSearch(query);
                  searchRef.current = query.trim().toLowerCase();

                  if (!query.trim()) {
                    setSearchResults([]);
                    return;
                  }

                  const socket = socketRef.current;

                  if (socket?.readyState === WebSocket.OPEN) {
                    socket.send(
                      JSON.stringify({
                        type: "search",
                        query: query.trim().toLowerCase(),
                      }),
                    );
                  }
                }}
                className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
              />
            </div>
          </div>

          {/* Conversation list */}
          <nav
            aria-label="Conversations"
            className="flex-1 overflow-y-auto px-3"
          >
            <p className="px-3 pb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Messages
            </p>

            {searchResults.length > 0 && (
              <div className="mb-4">
                <p className="px-3 pb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  People
                </p>

                {searchResults.map((username) => (
                  <button
                    key={username}
                    type="button"
                    onClick={() => startConversation(username)}
                    className="mb-1 flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-slate-50"
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700">
                      {username.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">
                        {username}
                      </p>
                      <p className="text-xs text-green-600">Online</p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {filteredChats.map((chat) => (
              <div
                key={chat.id}
                className="group mb-1 flex items-center gap-1"
                onContextMenu={(event) => {
                  event.preventDefault();

                  setContextMenu({
                    type: "chat",
                    chatId: chat.id,
                    x: Math.max(
                      8,
                      Math.min(event.clientX, window.innerWidth - 176),
                    ),
                    y: Math.max(
                      8,
                      Math.min(event.clientY, window.innerHeight - 60),
                    ),
                  });
                }}
                onTouchStart={(event) => {
                  const touch = event.touches[0];
                  const x = touch.clientX;
                  const y = touch.clientY;

                  longPressTimer.current = setTimeout(() => {
                    setContextMenu({
                      type: "chat",
                      chatId: chat.id,
                      x: Math.max(8, Math.min(x, window.innerWidth - 176)),
                      y: Math.max(8, Math.min(y, window.innerHeight - 60)),
                    });
                  }, 600);
                }}
                onTouchEnd={() => {
                  if (longPressTimer.current)
                    clearTimeout(longPressTimer.current);
                }}
                onTouchMove={() => {
                  if (longPressTimer.current)
                    clearTimeout(longPressTimer.current);
                }}
                onTouchCancel={() => {
                  if (longPressTimer.current)
                    clearTimeout(longPressTimer.current);
                }}
              >
                <button
                  onClick={() => selectChat(chat.id)}
                  aria-current={activeChatId === chat.id ? "true" : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-left transition ${
                    activeChatId === chat.id
                      ? "bg-indigo-50"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${chat.color}`}
                  >
                    {chat.initials}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-slate-800">
                        {chat.name}
                      </p>

                      <span className="shrink-0 text-xs text-slate-400">
                        {chat.time}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="truncate text-xs text-slate-500">
                        {chat.lastMessage}
                      </p>

                      {chat.unread > 0 && (
                        <span
                          aria-label={`${chat.unread} unread messages`}
                          className="flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-xs font-medium text-white"
                        >
                          {chat.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </div>
            ))}

            {chats.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-400">
                No conversations yet.
              </p>
            ) : filteredChats.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-400">
                No conversations found.
              </p>
            ) : null}
          </nav>

          {/* Current user */}
          <div className="border-t border-slate-100 p-4">
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">
                {currentUser.charAt(0).toUpperCase()}
              </div>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-800">
                  {currentUser}
                </p>
                <p className="truncate text-xs text-slate-400">
                  @{currentUser.toLowerCase()}
                </p>
              </div>

              <button
                type="button"
                onClick={logoutUser}
                title="Log out"
                aria-label="Log out"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </button>
            </div>
          </div>
        </aside>

        {/* Chat area: hidden on mobile until a chat is opened */}
        {activeChat ? (
          <section
            className={`${
              mobileChatOpen ? "flex" : "hidden"
            } min-w-0 flex-1 flex-col md:flex`}
          >
            {/* Chat header */}
            <header className="flex items-center gap-3 border-b border-slate-100 px-4 py-4 md:px-6">
              <button
                type="button"
                onClick={() => setMobileChatOpen(false)}
                aria-label="Back to conversations"
                className="-ml-1 flex h-9 w-9 items-center justify-center rounded-full text-lg text-slate-500 transition hover:bg-slate-100 md:hidden"
              >
                ←
              </button>

              <div
                aria-hidden="true"
                className={`flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold ${activeChat.color}`}
              >
                {activeChat.initials}
              </div>
              <div>
                <h2 className="font-semibold text-slate-900">
                  {activeChat.name}
                </h2>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      activeChat.status === "Online"
                        ? "bg-green-500"
                        : "bg-slate-300"
                    }`}
                  />
                  {activeChat.status}
                </p>
              </div>

              <div className="ml-auto hidden text-xs font-medium text-slate-400 sm:block">
                JoTalk Chat
              </div>
            </header>

            {/* Messages */}
            <div
              role="log"
              aria-live="polite"
              aria-label={`Conversation with ${activeChat.name}`}
              className="flex flex-1 flex-col gap-4 overflow-y-auto bg-[#f8f9fc] px-4 py-6 md:px-6"
            >
              {activeChat.messages.map((message) => (
                <div
                  key={message.id}
                  className={`group flex items-center gap-2 ${
                    message.sentByMe ? "justify-end" : "justify-start"
                  }`}
                  onContextMenu={(event) => {
                    if (!message.sentByMe) return;

                    event.preventDefault();

                    setContextMenu({
                      type: "message",
                      chatId: activeChat.id,
                      messageId: message.id,
                      x: Math.max(
                        8,
                        Math.min(event.clientX, window.innerWidth - 176),
                      ),
                      y: Math.max(
                        8,
                        Math.min(event.clientY, window.innerHeight - 60),
                      ),
                    });
                  }}
                  onTouchStart={(event) => {
                    if (!message.sentByMe) return;

                    const touch = event.touches[0];
                    const x = touch.clientX;
                    const y = touch.clientY;

                    longPressTimer.current = setTimeout(() => {
                      setContextMenu({
                        type: "message",
                        chatId: activeChat.id,
                        messageId: message.id,
                        x: Math.max(8, Math.min(x, window.innerWidth - 176)),
                        y: Math.max(8, Math.min(y, window.innerHeight - 60)),
                      });
                    }, 600);
                  }}
                  onTouchEnd={() => {
                    if (longPressTimer.current)
                      clearTimeout(longPressTimer.current);
                  }}
                  onTouchMove={() => {
                    if (longPressTimer.current)
                      clearTimeout(longPressTimer.current);
                  }}
                  onTouchCancel={() => {
                    if (longPressTimer.current)
                      clearTimeout(longPressTimer.current);
                  }}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm md:max-w-[75%] ${
                      message.sentByMe
                        ? "rounded-br-sm bg-indigo-600 text-white"
                        : "rounded-bl-sm border border-slate-100 bg-white text-slate-700"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                      {message.text}
                    </p>

                    <p
                      className={`mt-1 text-right text-[10px] ${
                        message.sentByMe ? "text-indigo-200" : "text-slate-400"
                      }`}
                    >
                      {message.time}
                    </p>
                  </div>
                </div>
              ))}

              {/* Scroll anchor */}
              <div ref={bottomRef} />
            </div>

            {/* Message input */}
            <form
              onSubmit={handleSubmit}
              className="border-t border-slate-100 bg-white p-4 md:p-5"
            >
              <div className="flex items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 focus-within:border-indigo-400">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                  aria-label="Write a message"
                  placeholder="Write a message..."
                  className="max-h-32 min-w-0 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Send
                </button>
              </div>
              <p className="mt-3 text-center text-xs text-slate-400">
                JoTalk frontend prototype · Enter to send, Shift+Enter for a new
                line · Messages are not encrypted yet.
              </p>
            </form>
          </section>
        ) : (
          <section className="hidden flex-1 items-center justify-center bg-[#f8f9fc] md:flex">
            <p className="text-sm text-slate-400">
              {chats.length === 0
                ? "No conversations yet."
                : "Select a conversation to start chatting."}
            </p>
          </section>
        )}
      </div>
      {contextMenu && (
        <>
          {/* Transparent background to close the menu */}
          <button
            type="button"
            aria-label="Close context menu"
            className="fixed inset-0 z-[60] cursor-default bg-transparent"
            onClick={() => setContextMenu(null)}
          />

          {/* Context menu */}
          <div
            role="menu"
            onContextMenu={(event) => event.preventDefault()}
            className="fixed z-[61] min-w-36 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-xl"
            style={{
              top: contextMenu.y,
              left: contextMenu.x,
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (contextMenu.type === "message") {
                  deleteMessage(contextMenu.chatId, contextMenu.messageId);
                } else {
                  deleteChat(contextMenu.chatId);
                }

                setContextMenu(null);
              }}
              className="flex w-full items-center px-4 py-2.5 text-left text-sm text-red-600 transition hover:bg-red-50"
            >
              <span className="mr-2">🗑</span>
              Delete
            </button>
          </div>
        </>
      )}
    </main>
  );
}
