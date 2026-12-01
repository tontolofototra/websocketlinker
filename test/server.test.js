import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { WebSocket } from "ws";
import { createWebSocketLinker } from "../server.js";

async function connect(address) {
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  await once(socket, "open");
  return socket;
}

function observe(socket) {
  const messages = [];
  const waiters = [];
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString());
    const resolve = waiters.shift();
    if (resolve) resolve(message);
    else messages.push(message);
  });
  return () => {
    if (messages.length) return Promise.resolve(messages.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = waiters.indexOf(onMessage);
        if (index !== -1) waiters.splice(index, 1);
        reject(new Error("Timed out waiting for a WebSocket message."));
      }, 2000);
      function onMessage(message) {
        clearTimeout(timer);
        resolve(message);
      }
      waiters.push(onMessage);
    });
  };
}

function expectNoMessage(socket, duration) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      resolve();
    }, duration);
    function onMessage() {
      clearTimeout(timer);
      reject(new Error("Received a message for an unsubscribed ID."));
    }
    socket.once("message", onMessage);
  });
}

test("relays text and JSON data only to subscribers of the requested ID", async (t) => {
  const relay = createWebSocketLinker();
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  t.after(() => relay.close());
  const address = relay.server.address();
  const sender = await connect(address);
  const receiver = await connect(address);
  const otherChannel = await connect(address);
  const nextSenderMessage = observe(sender);
  const nextReceiverMessage = observe(receiver);
  const nextOtherChannelMessage = observe(otherChannel);
  t.after(() => {
    sender.terminate();
    receiver.terminate();
    otherChannel.terminate();
  });

  sender.send(JSON.stringify({ action: "subscribe", id: "geo" }));
  receiver.send(JSON.stringify({ action: "subscribe", id: "geo" }));
  otherChannel.send(JSON.stringify({ action: "subscribe", id: "weather" }));
  assert.deepEqual(await nextSenderMessage(), { action: "subscribed", id: "geo" });
  assert.deepEqual(await nextReceiverMessage(), { action: "subscribed", id: "geo" });
  assert.deepEqual(await nextOtherChannelMessage(), { action: "subscribed", id: "weather" });

  const senderEvent = nextSenderMessage();
  const receiverEvent = nextReceiverMessage();
  sender.send(JSON.stringify({ action: "send", id: "geo", data: { lat: 1, lng: 2 } }));
  const expected = { action: "message", id: "geo", data: { lat: 1, lng: 2 } };
  assert.deepEqual(await senderEvent, expected);
  assert.deepEqual(await receiverEvent, expected);
  assert.deepEqual(await nextSenderMessage(), { action: "sent", id: "geo", recipients: 2 });
  await expectNoMessage(otherChannel, 50);

  const longText = "x".repeat(256 * 1024);
  const longTextFromSender = nextSenderMessage();
  const longTextFromReceiver = nextReceiverMessage();
  sender.send(JSON.stringify({ action: "send", id: "geo", data: longText }));
  const longTextEvent = { action: "message", id: "geo", data: longText };
  assert.deepEqual(await longTextFromSender, longTextEvent);
  assert.deepEqual(await longTextFromReceiver, longTextEvent);
  assert.deepEqual(await nextSenderMessage(), { action: "sent", id: "geo", recipients: 2 });
});

test("returns a useful protocol error for invalid JSON", async (t) => {
  const relay = createWebSocketLinker();
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  t.after(() => relay.close());
  const socket = await connect(relay.server.address());
  const nextMessage = observe(socket);
  t.after(() => socket.terminate());

  socket.send("{not json");
  assert.deepEqual(await nextMessage(), { action: "error", error: "Message must be valid JSON." });
});

test("serves the browser test page and health endpoint", async (t) => {
  const relay = createWebSocketLinker();
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  t.after(() => relay.close());
  const address = relay.server.address();
  const origin = `http://127.0.0.1:${address.port}`;

  const health = await fetch(`${origin}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const page = await fetch(`${origin}/test.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /WebSocketLinker test client/);
});
