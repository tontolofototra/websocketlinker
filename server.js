import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const directory = path.dirname(fileURLToPath(import.meta.url));
const maxMessageSize = 16 * 1024 * 1024;
const maxChannelIdLength = 128;

function isValidId(id) {
  return typeof id === "string" &&
    id.length > 0 &&
    id.length <= maxChannelIdLength &&
    !/[\u0000-\u001f\u007f]/.test(id);
}

function sendJson(socket, value) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(value));
  }
}

export function createWebSocketLinker() {
  const subscribers = new Map();
  const clientChannels = new Map();

  const server = createServer((request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "no-store");

    if (request.method === "GET" && (request.url === "/" || request.url === "/test.html")) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      createReadStream(path.join(directory, "test.html")).pipe(response);
      return;
    }

    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ status: "ok" }));
      return;
    }

    response.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: "Not found" }));
  });

  const webSocketServer = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: maxMessageSize
  });

  webSocketServer.on("connection", (socket) => {
    clientChannels.set(socket, new Set());

    socket.on("message", (rawMessage) => {
      let message;
      try {
        message = JSON.parse(rawMessage.toString("utf8"));
      } catch {
        sendJson(socket, { action: "error", error: "Message must be valid JSON." });
        return;
      }

      if (!message || typeof message !== "object" || Array.isArray(message)) {
        sendJson(socket, { action: "error", error: "Message must be a JSON object." });
        return;
      }
      if (!isValidId(message.id)) {
        sendJson(socket, {
          action: "error",
          error: `id must be a non-empty string of at most ${maxChannelIdLength} characters.`
        });
        return;
      }

      if (message.action === "subscribe") {
        let channel = subscribers.get(message.id);
        if (!channel) {
          channel = new Set();
          subscribers.set(message.id, channel);
        }
        channel.add(socket);
        clientChannels.get(socket).add(message.id);
        sendJson(socket, { action: "subscribed", id: message.id });
        return;
      }

      if (message.action === "send") {
        if (!Object.hasOwn(message, "data")) {
          sendJson(socket, { action: "error", id: message.id, error: "send requires a data field." });
          return;
        }
        const channel = subscribers.get(message.id);
        let recipients = 0;
        if (channel) {
          const event = JSON.stringify({ action: "message", id: message.id, data: message.data });
          for (const subscriber of channel) {
            if (subscriber.readyState === WebSocket.OPEN) {
              subscriber.send(event);
              recipients += 1;
            }
          }
        }
        sendJson(socket, { action: "sent", id: message.id, recipients });
        return;
      }

      sendJson(socket, { action: "error", error: "action must be subscribe or send." });
    });

    socket.on("close", () => {
      for (const id of clientChannels.get(socket) || []) {
        const channel = subscribers.get(id);
        channel?.delete(socket);
        if (channel?.size === 0) subscribers.delete(id);
      }
      clientChannels.delete(socket);
    });
  });

  webSocketServer.on("error", (error) => {
    console.error("WebSocket server error:", error);
  });

  return {
    server,
    webSocketServer,
    close() {
      for (const socket of webSocketServer.clients) socket.terminate();
      return new Promise((resolve, reject) => {
        webSocketServer.close((webSocketError) => {
          server.close((httpError) => {
            const error = webSocketError || httpError;
            if (error) reject(error);
            else resolve();
          });
        });
      });
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "127.0.0.1";
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  const { server } = createWebSocketLinker();
  server.listen(port, host, () => {
    console.log(`WebSocketLinker listening on http://${host}:${port} (WebSocket: /ws)`);
  });
}
