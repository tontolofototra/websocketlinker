# WebSocketLinker

WebSocketLinker is a small WebSocket relay. Clients subscribe to a string ID,
then send JSON data to that ID. The server forwards each message to every
currently connected subscriber of the same ID.

## Requirements

- Node.js 20 or newer
- npm

## Run

```sh
npm install
npm start
```

By default the HTTP test page and WebSocket server listen on
`http://127.0.0.1:8080`. Open <http://127.0.0.1:8080/test.html> to try it.
Set `PORT` and `HOST` to change the listener, for example:

```sh
HOST=0.0.0.0 PORT=8080 npm start
```

The WebSocket endpoint is `/ws`; the HTTP health endpoint is `/health`.

## JSON protocol

Each client sends one JSON object per WebSocket message. An `id` is a
non-empty string, at most 128 characters. IDs are case-sensitive.

### Subscribe to a channel

```json
{"action":"subscribe","id":"geo"}
```

The server confirms:

```json
{"action":"subscribed","id":"geo"}
```

A client can subscribe to multiple IDs over one connection. Subscriptions are
removed automatically when the connection closes.

### Send data to a channel

```json
{"action":"send","id":"geo","data":"latitude=48.8566, longitude=2.3522"}
```

`data` can be a short or long string, a JSON object or array, a number, a
boolean, or `null`. JSON values are forwarded without changing their structure.
For example:

```json
{"action":"send","id":"geo","data":{"latitude":48.8566,"longitude":2.3522}}
```

Every subscriber receives:

```json
{"action":"message","id":"geo","data":{"latitude":48.8566,"longitude":2.3522}}
```

The sender also receives the message if it subscribed to that ID. The sender
gets a separate acknowledgement:

```json
{"action":"sent","id":"geo","recipients":2}
```

`recipients` is the number of open subscribers at send time. Sending to an ID
with no subscribers is valid and returns `recipients: 0`; messages are not
stored for later delivery. An invalid request receives an `action: "error"`
object.

## Try it with two clients

1. Open <http://127.0.0.1:8080/test.html> in two browser tabs.
2. Connect in each tab and subscribe both to `geo`.
3. Send text or JSON from either tab and inspect the incoming event log in both.

The test page's JSON mode parses the text field before sending it as `data`.
With JSON mode off, the field is sent as a string, including long text.

## Running tests

```sh
npm test
```

## Security

There is no authentication, authorization, TLS termination, or persistence.
Anyone who can reach the WebSocket endpoint can subscribe to an ID and publish
to it; IDs are routing labels, not secrets. Do not send credentials, personal
information, or other sensitive data through an exposed instance. Run behind
an authenticated TLS proxy or add application-level access controls before
making it available to untrusted users. The default listener is loopback-only;
binding to `0.0.0.0` exposes the service to reachable network interfaces.

The server accepts WebSocket messages up to 16 MiB. Messages are relayed only
to clients subscribed at send time and are not queued or persisted.

## License

MIT
