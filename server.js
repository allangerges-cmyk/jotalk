const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 3001;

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

      // Only accept chat messages for now
      if (
        message.type !== "message" ||
        typeof message.text !== "string" ||
        !message.text.trim()
      ) {
        return;
      }

      console.log("Received:", message.text);

      // Forward the message to every other connected device
      wss.clients.forEach((client) => {
        if (client !== socket && client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify(message));
        }
      });
    } catch (error) {
      console.error("Invalid message received:", error);
    }
  });

  socket.on("close", () => {
    console.log("A device disconnected.");
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error);
  });
});
