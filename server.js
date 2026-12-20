require("dotenv").config();
const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 3001;

// Store currently connected users
const activeUsers = new Map();

// Start the WebSocket server
const wss = new WebSocketServer({
  host: "0.0.0.0",
  port: PORT,
});

console.log(`WebSocket server running on port ${PORT}`);

wss.on("connection", (socket) => {
  console.log("A device connected!");

  socket.on("message", (data) => {
    try {
      const message = JSON.parse(data.toString());

      // Register a new user
      if (message.type === "register") {
        // One username per connection
        if (socket.username) {
          socket.send(
            JSON.stringify({
              type: "register",
              success: false,
              error: "You are already registered.",
            }),
          );
          return;
        }

        const username = message.username?.trim();
        const usernameKey = username?.toLowerCase();

        if (!username) {
          socket.send(
            JSON.stringify({
              type: "register",
              success: false,
              error: "Username cannot be empty.",
            }),
          );
          return;
        }

        if (activeUsers.has(usernameKey)) {
          socket.send(
            JSON.stringify({
              type: "register",
              success: false,
              error: "Username is already taken.",
            }),
          );
          return;
        }

        activeUsers.set(usernameKey, socket);
        socket.username = usernameKey;

        console.log(`${username} registered.`);

        socket.send(
          JSON.stringify({
            type: "register",
            success: true,
            username,
          }),
        );

        return;
      }

      // Search for registered users
      if (message.type === "search") {
        // Only registered users can search
        if (!socket.username) {
          socket.send(
            JSON.stringify({
              type: "search",
              success: false,
              error: "You must register first.",
              users: [],
            }),
          );
          return;
        }

        const query =
          typeof message.query === "string"
            ? message.query.trim().toLowerCase()
            : "";

        if (!query) {
          socket.send(
            JSON.stringify({
              type: "search",
              success: true,
              query,
              users: [],
            }),
          );
          return;
        }

        const users = [];

        for (const username of activeUsers.keys()) {
          // Don't include yourself in the results
          if (username !== socket.username && username.includes(query)) {
            users.push(username);
          }
        }

        socket.send(
          JSON.stringify({
            type: "search",
            success: true,
            query,
            users: users.slice(0, 10),
          }),
        );

        return;
      }

      // Handle private messages
      if (message.type === "message") {
        if (!socket.username) return;

        const recipient =
          typeof message.to === "string" ? message.to.trim().toLowerCase() : "";

        const recipientSocket = activeUsers.get(recipient);

        console.log("SERVER RECEIVED:", {
          text: message.text,
          iv: message.iv,
        });

        if (!recipientSocket || recipientSocket.readyState !== WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: "message_error",
              error: "This user is no longer online.",
            }),
          );
          return;
        }

        if (
          typeof message.text !== "string" ||
          !message.text.trim() ||
          typeof message.iv !== "string" ||
          !message.iv.trim() ||
          typeof message.id !== "string" ||
          typeof message.time !== "string"
        ) {
          return;
        }

        recipientSocket.send(
          JSON.stringify({
            type: "message",
            from: socket.username,
            id: message.id,
            text: message.text,
            iv: message.iv,
            time: message.time,
          }),
        );

        console.log(`${socket.username} sent a message to ${recipient}.`);
        return;
      }
    } catch (error) {
      console.error("Invalid message received:", error);
    }
  });

  socket.on("close", () => {
    if (socket.username && activeUsers.get(socket.username) === socket) {
      activeUsers.delete(socket.username);
      console.log(`${socket.username} disconnected.`);
    }
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error);
  });
});
