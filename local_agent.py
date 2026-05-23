import base64
import hashlib
import json
import selectors
import socket
import struct
import threading
import uuid


HOST = "127.0.0.1"
PORT = 17321
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class Agent:
    def __init__(self, ws):
        self.ws = ws
        self.channels = {}
        self.lock = threading.Lock()

    def send_json(self, payload):
        self.ws.send_text(json.dumps(payload, ensure_ascii=False))

    def handle(self, message):
        msg_type = message.get("type")
        if msg_type == "tcpServer.listen":
            self.listen_tcp(message)
        elif msg_type == "channel.send":
            self.send_channel_data(message)

    def listen_tcp(self, message):
        channel_id = message["channelId"]
        payload = message.get("payload") or {}
        host = payload.get("host", "0.0.0.0")
        port = int(payload.get("port", 502))
        server = TcpServerChannel(self, channel_id, host, port)
        with self.lock:
            old = self.channels.get(channel_id)
            if old:
                old.close()
            self.channels[channel_id] = server
        server.start()
        self.send_json({
            "type": "tcpServer.listening",
            "channelId": channel_id,
            "host": host,
            "port": port,
        })

    def send_channel_data(self, message):
        channel = self.channels.get(message.get("channelId"))
        if not channel:
            return
        data = bytes.fromhex((message.get("data") or "").replace(" ", ""))
        channel.send(data, message.get("target") or {"mode": "default"})

    def close(self):
        with self.lock:
            channels = list(self.channels.values())
            self.channels.clear()
        for channel in channels:
            channel.close()


class TcpServerChannel:
    def __init__(self, agent, channel_id, host, port):
        self.agent = agent
        self.channel_id = channel_id
        self.host = host
        self.port = port
        self.server = None
        self.peers = {}
        self.closed = threading.Event()

    def start(self):
        thread = threading.Thread(target=self.run, daemon=True)
        thread.start()

    def run(self):
        selector = selectors.DefaultSelector()
        self.server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.server.bind((self.host, self.port))
        self.server.listen()
        self.server.setblocking(False)
        selector.register(self.server, selectors.EVENT_READ, self.accept)

        while not self.closed.is_set():
            for key, _ in selector.select(timeout=0.2):
                callback = key.data
                callback(selector, key.fileobj)

        selector.close()

    def accept(self, selector, server):
        client, address = server.accept()
        client.setblocking(False)
        peer_id = "peer-" + uuid.uuid4().hex[:8]
        self.peers[peer_id] = client
        selector.register(client, selectors.EVENT_READ, lambda sel, sock: self.read(sel, sock, peer_id, address))
        self.agent.send_json({
            "type": "tcpServer.peerConnected",
            "channelId": self.channel_id,
            "peerId": peer_id,
            "address": address[0],
            "port": address[1],
        })

    def read(self, selector, client, peer_id, address):
        try:
            data = client.recv(65535)
        except OSError:
            data = b""
        if not data:
            self.disconnect(selector, client, peer_id)
            return
        self.agent.send_json({
            "type": "channel.data",
            "channelId": self.channel_id,
            "peerId": peer_id,
            "data": data.hex(" ").upper(),
        })

    def disconnect(self, selector, client, peer_id):
        try:
            selector.unregister(client)
        except Exception:
            pass
        try:
            client.close()
        except OSError:
            pass
        self.peers.pop(peer_id, None)
        self.agent.send_json({
            "type": "tcpServer.peerClosed",
            "channelId": self.channel_id,
            "peerId": peer_id,
        })

    def send(self, data, target):
        mode = target.get("mode")
        if mode == "peer":
            peers = [self.peers.get(target.get("peerId"))]
        elif mode == "broadcast":
            peers = list(self.peers.values())
        else:
            peers = list(self.peers.values())[:1]
        for peer in filter(None, peers):
            peer.sendall(data)

    def close(self):
        self.closed.set()
        for peer in list(self.peers.values()):
            try:
                peer.close()
            except OSError:
                pass
        self.peers.clear()
        if self.server:
            try:
                self.server.close()
            except OSError:
                pass


class WebSocket:
    def __init__(self, conn):
        self.conn = conn
        self.lock = threading.Lock()

    def handshake(self):
        request = self.conn.recv(8192).decode("utf-8", "ignore")
        key = ""
        for line in request.split("\r\n"):
            if line.lower().startswith("sec-websocket-key:"):
                key = line.split(":", 1)[1].strip()
                break
        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        response = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        )
        self.conn.sendall(response.encode("ascii"))

    def read_text(self):
        header = self.recv_exact(2)
        if not header:
            return None
        first, second = header
        opcode = first & 0x0F
        if opcode == 8:
            return None
        masked = second & 0x80
        length = second & 0x7F
        if length == 126:
            length = struct.unpack("!H", self.recv_exact(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", self.recv_exact(8))[0]
        mask = self.recv_exact(4) if masked else b"\x00\x00\x00\x00"
        payload = bytearray(self.recv_exact(length))
        if masked:
            for index in range(length):
                payload[index] ^= mask[index % 4]
        return payload.decode("utf-8")

    def recv_exact(self, size):
        chunks = []
        remaining = size
        while remaining:
            chunk = self.conn.recv(remaining)
            if not chunk:
                return b""
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def send_text(self, text):
        payload = text.encode("utf-8")
        if len(payload) < 126:
            header = struct.pack("!BB", 0x81, len(payload))
        elif len(payload) < 65536:
            header = struct.pack("!BBH", 0x81, 126, len(payload))
        else:
            header = struct.pack("!BBQ", 0x81, 127, len(payload))
        with self.lock:
            self.conn.sendall(header + payload)

    def close(self):
        try:
            self.conn.close()
        except OSError:
            pass


def serve():
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((HOST, PORT))
    listener.listen()
    print(f"PulseLink local agent listening on ws://{HOST}:{PORT}")
    while True:
        conn, _ = listener.accept()
        ws = WebSocket(conn)
        agent = Agent(ws)
        try:
            ws.handshake()
            while True:
                text = ws.read_text()
                if text is None:
                    break
                agent.handle(json.loads(text))
        except Exception as exc:
            print(f"client closed: {exc}")
        finally:
            agent.close()
            ws.close()


if __name__ == "__main__":
    serve()
