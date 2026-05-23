const state = {
  sessions: [],
  activeId: null,
  logs: [],
  rxBytes: 0,
  txBytes: 0,
  packetCount: 0,
  agent: null,
  agentConnected: false,
  protocol: "raw",
};

const els = {
  connectSerialBtn: document.querySelector("#connectSerialBtn"),
  createTcpServerBtn: document.querySelector("#createTcpServerBtn"),
  connectAgentBtn: document.querySelector("#connectAgentBtn"),
  listenTcpBtn: document.querySelector("#listenTcpBtn"),
  sessionList: document.querySelector("#sessionList"),
  terminalOutput: document.querySelector("#terminalOutput"),
  activeTitle: document.querySelector("#activeTitle"),
  activeSubtitle: document.querySelector("#activeSubtitle"),
  statSessions: document.querySelector("#statSessions"),
  statRx: document.querySelector("#statRx"),
  statTx: document.querySelector("#statTx"),
  agentUrlInput: document.querySelector("#agentUrlInput"),
  agentStatus: document.querySelector("#agentStatus"),
  baudRateInput: document.querySelector("#baudRateInput"),
  dataBitsInput: document.querySelector("#dataBitsInput"),
  parityInput: document.querySelector("#parityInput"),
  stopBitsInput: document.querySelector("#stopBitsInput"),
  tcpHostInput: document.querySelector("#tcpHostInput"),
  tcpPortInput: document.querySelector("#tcpPortInput"),
  hexViewToggle: document.querySelector("#hexViewToggle"),
  timestampToggle: document.querySelector("#timestampToggle"),
  clearLogBtn: document.querySelector("#clearLogBtn"),
  exportLogBtn: document.querySelector("#exportLogBtn"),
  sendInput: document.querySelector("#sendInput"),
  sendBtn: document.querySelector("#sendBtn"),
  saveCommandBtn: document.querySelector("#saveCommandBtn"),
  hexSendToggle: document.querySelector("#hexSendToggle"),
  lineEndingSelect: document.querySelector("#lineEndingSelect"),
  sendTargetSelect: document.querySelector("#sendTargetSelect"),
  peerList: document.querySelector("#peerList"),
  metricStatus: document.querySelector("#metricStatus"),
  metricPeers: document.querySelector("#metricPeers"),
  metricPackets: document.querySelector("#metricPackets"),
  metricLast: document.querySelector("#metricLast"),
  quickCommands: document.querySelector("#quickCommands"),
  protocolTabs: document.querySelector("#protocolTabs"),
};

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 7)}`;
}

function activeSession() {
  return state.sessions.find((session) => session.id === state.activeId) || null;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

function hexToBytes(value) {
  const compact = value.replace(/\s+/g, "");
  if (!compact) return new Uint8Array();
  if (compact.length % 2 !== 0 || /[^0-9a-fA-F]/.test(compact)) {
    throw new Error("HEX 格式无效，请使用偶数字符，例如 01 03 00 00");
  }
  const bytes = new Uint8Array(compact.length / 2);
  for (let index = 0; index < compact.length; index += 2) {
    bytes[index / 2] = parseInt(compact.slice(index, index + 2), 16);
  }
  return bytes;
}

function textToBytes(value) {
  return new TextEncoder().encode(value);
}

function bytesToText(bytes) {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function addSession(session) {
  state.sessions.unshift(session);
  state.activeId = session.id;
  render();
}

function updateSession(id, patch) {
  const session = state.sessions.find((item) => item.id === id);
  if (!session) return;
  Object.assign(session, patch);
  render();
}

function addLog({ sessionId = state.activeId, direction = "event", data, text, peer, error = false }) {
  const bytes = data instanceof Uint8Array ? data : null;
  const log = {
    id: uid("log"),
    sessionId,
    direction: error ? "error" : direction,
    data: bytes,
    text: text || (bytes ? bytesToText(bytes) : ""),
    hex: bytes ? bytesToHex(bytes) : "",
    peer,
    timestamp: new Date(),
  };
  state.logs.push(log);
  if (state.logs.length > 1500) state.logs.shift();
  if (bytes && direction === "rx") state.rxBytes += bytes.length;
  if (bytes && direction === "tx") state.txBytes += bytes.length;
  state.packetCount += 1;
  render();
}

function render() {
  const active = activeSession();
  els.statSessions.textContent = String(state.sessions.length);
  els.statRx.textContent = formatBytes(state.rxBytes);
  els.statTx.textContent = formatBytes(state.txBytes);

  els.sessionList.innerHTML = state.sessions.length
    ? state.sessions.map(renderSessionItem).join("")
    : `<span class="muted">还没有会话。</span>`;

  els.activeTitle.textContent = active ? active.name : "尚未建立会话";
  els.activeSubtitle.textContent = active ? sessionSubtitle(active) : "选择串口或创建 TCP 服务端后开始调试";
  els.metricStatus.textContent = active ? active.status : "Idle";
  els.metricPeers.textContent = active?.peers ? String(active.peers.length) : "0";
  els.metricPackets.textContent = String(state.packetCount);
  els.metricLast.textContent = state.logs.at(-1)?.timestamp.toLocaleTimeString() || "--";

  renderLogs(active);
  renderPeers(active);
}

function renderSessionItem(session) {
  const activeClass = session.id === state.activeId ? " active" : "";
  return `
    <button class="session-item${activeClass}" data-session-id="${session.id}" type="button">
      <span class="session-head">
        <strong>${escapeHtml(session.name)}</strong>
        <span class="badge ${escapeHtml(session.status)}">${escapeHtml(session.status)}</span>
      </span>
      <small>${escapeHtml(sessionSubtitle(session))}</small>
    </button>
  `;
}

function sessionSubtitle(session) {
  if (session.type === "serial") return `${session.config.baudRate} bps / ${session.config.dataBits}${session.config.parity[0].toUpperCase()}${session.config.stopBits}`;
  if (session.type === "tcp-server") return `${session.config.host}:${session.config.port} / ${session.peers.length} clients`;
  return "未知通道";
}

function renderLogs(active) {
  if (!active) {
    els.terminalOutput.innerHTML = `<div class="empty-state"><strong>等待连接</strong><span>接收数据、连接事件和协议解析结果会显示在这里。</span></div>`;
    return;
  }
  const logs = state.logs.filter((log) => log.sessionId === active.id).slice(-500);
  if (!logs.length) {
    els.terminalOutput.innerHTML = `<div class="empty-state"><strong>${escapeHtml(active.name)}</strong><span>会话已就绪，等待数据。</span></div>`;
    return;
  }
  els.terminalOutput.innerHTML = logs.map((log) => {
    const stamp = els.timestampToggle.checked ? log.timestamp.toLocaleTimeString() : "";
    const payload = els.hexViewToggle.checked && log.hex ? log.hex : log.text;
    const peer = log.peer ? ` [${log.peer}]` : "";
    return `
      <div class="log-row ${log.direction}">
        <span class="time">${escapeHtml(stamp)}</span>
        <span class="dir">${escapeHtml(log.direction.toUpperCase())}</span>
        <span class="payload">${escapeHtml(peer + " " + payload)}</span>
      </div>
    `;
  }).join("");
  els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
}

function renderPeers(active) {
  if (!active || active.type !== "tcp-server") {
    els.peerList.innerHTML = `<span class="muted">TCP 服务端会话建立后显示远端客户端。</span>`;
    return;
  }
  els.peerList.innerHTML = active.peers.length
    ? active.peers.map((peer) => `<button class="peer-item" data-peer-id="${peer.id}" type="button">${escapeHtml(peer.label)}</button>`).join("")
    : `<span class="muted">正在监听，暂无客户端连接。</span>`;

  const peerOptions = [
    `<option value="default">默认</option>`,
    `<option value="broadcast">全部客户端</option>`,
    ...active.peers.map((peer) => `<option value="${escapeHtml(peer.id)}">${escapeHtml(peer.label)}</option>`),
  ];
  els.sendTargetSelect.innerHTML = peerOptions.join("");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function connectSerial() {
  if (!("serial" in navigator)) {
    addLog({ text: "当前浏览器不支持 Web Serial API。请使用 Chrome / Edge，并通过 localhost 或 HTTPS 访问。", error: true });
    return;
  }

  try {
    const port = await navigator.serial.requestPort();
    const config = {
      baudRate: Number(els.baudRateInput.value),
      dataBits: Number(els.dataBitsInput.value),
      stopBits: Number(els.stopBitsInput.value),
      parity: els.parityInput.value,
      flowControl: "none",
    };
    const session = {
      id: uid("serial"),
      type: "serial",
      name: "Serial Port",
      status: "opening",
      config,
      port,
      reader: null,
    };
    addSession(session);
    await port.open(config);
    updateSession(session.id, { status: "connected" });
    addLog({ sessionId: session.id, text: "串口已连接。" });
    readSerialLoop(session);
  } catch (error) {
    addLog({ text: `串口连接失败：${error.message}`, error: true });
  }
}

async function readSerialLoop(session) {
  while (session.port?.readable) {
    const reader = session.port.readable.getReader();
    session.reader = reader;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) addLog({ sessionId: session.id, direction: "rx", data: value });
      }
    } catch (error) {
      addLog({ sessionId: session.id, text: `串口读取异常：${error.message}`, error: true });
      updateSession(session.id, { status: "error" });
    } finally {
      reader.releaseLock();
    }
    break;
  }
}

function createTcpServerSession() {
  const session = {
    id: uid("tcp-server"),
    type: "tcp-server",
    name: "TCP Server",
    status: "idle",
    config: {
      host: els.tcpHostInput.value.trim() || "0.0.0.0",
      port: Number(els.tcpPortInput.value) || 502,
    },
    peers: [],
    agentChannelId: null,
  };
  addSession(session);
  addLog({
    sessionId: session.id,
    text: "TCP 服务端会话已创建。连接本地 Agent 后可开始监听。",
  });
}

function connectAgent() {
  const url = els.agentUrlInput.value.trim();
  if (!url) return;
  if (state.agent) state.agent.close();
  const socket = new WebSocket(url);
  state.agent = socket;
  els.agentStatus.textContent = "连接中...";

  socket.addEventListener("open", () => {
    state.agentConnected = true;
    els.agentStatus.textContent = "已连接。本地 TCP 能力可用。";
  });

  socket.addEventListener("close", () => {
    state.agentConnected = false;
    els.agentStatus.textContent = "未连接。本地 TCP 服务端需要 Agent 承载。";
  });

  socket.addEventListener("error", () => {
    state.agentConnected = false;
    els.agentStatus.textContent = "连接失败。请确认本地 Agent 已启动。";
  });

  socket.addEventListener("message", (event) => {
    try {
      handleAgentMessage(JSON.parse(event.data));
    } catch (error) {
      addLog({ text: `Agent 消息解析失败：${error.message}`, error: true });
    }
  });
}

function listenTcpServer() {
  const session = activeSession();
  if (!session || session.type !== "tcp-server") {
    createTcpServerSession();
    return;
  }

  session.config.host = els.tcpHostInput.value.trim() || "0.0.0.0";
  session.config.port = Number(els.tcpPortInput.value) || 502;

  if (!state.agentConnected || !state.agent) {
    updateSession(session.id, { status: "idle" });
    addLog({
      sessionId: session.id,
      text: "尚未连接本地 Agent。浏览器不能直接监听 TCP 端口，请启动 Agent 后再监听。",
      error: true,
    });
    return;
  }

  state.agent.send(JSON.stringify({
    type: "tcpServer.listen",
    requestId: uid("req"),
    channelId: session.id,
    payload: session.config,
  }));
  updateSession(session.id, { status: "listening" });
  addLog({ sessionId: session.id, text: `开始监听 ${session.config.host}:${session.config.port}` });
}

function handleAgentMessage(message) {
  const session = state.sessions.find((item) => item.id === message.channelId);
  if (!session) return;
  if (message.type === "tcpServer.peerConnected") {
    session.peers.push({
      id: message.peerId,
      label: `${message.address}:${message.port}`,
    });
    addLog({ sessionId: session.id, text: `客户端接入 ${message.address}:${message.port}` });
  }
  if (message.type === "tcpServer.peerClosed") {
    session.peers = session.peers.filter((peer) => peer.id !== message.peerId);
    addLog({ sessionId: session.id, text: `客户端断开 ${message.peerId}` });
  }
  if (message.type === "channel.data") {
    const bytes = hexToBytes(message.data || "");
    addLog({ sessionId: session.id, direction: "rx", data: bytes, peer: message.peerId });
  }
  render();
}

async function sendCurrent() {
  const session = activeSession();
  if (!session) {
    addLog({ text: "请先创建或选择会话。", error: true });
    return;
  }
  try {
    const raw = els.sendInput.value;
    const suffix = els.hexSendToggle.checked ? "" : JSON.parse(`"${els.lineEndingSelect.value}"`);
    const bytes = els.hexSendToggle.checked ? hexToBytes(raw) : textToBytes(raw + suffix);
    if (!bytes.length) return;

    if (session.type === "serial") {
      const writer = session.port.writable.getWriter();
      await writer.write(bytes);
      writer.releaseLock();
    } else if (session.type === "tcp-server") {
      if (!state.agentConnected || !state.agent) {
        throw new Error("TCP 发送需要先连接本地 Agent");
      }
      const targetValue = els.sendTargetSelect.value;
      const target = targetValue === "broadcast"
        ? { mode: "broadcast" }
        : targetValue === "default"
          ? { mode: "default" }
          : { mode: "peer", peerId: targetValue };
      state.agent.send(JSON.stringify({
        type: "channel.send",
        channelId: session.id,
        target,
        encoding: "hex",
        data: bytesToHex(bytes),
      }));
    }

    addLog({ sessionId: session.id, direction: "tx", data: bytes });
  } catch (error) {
    addLog({ sessionId: session.id, text: `发送失败：${error.message}`, error: true });
  }
}

function exportLogs() {
  const active = activeSession();
  const rows = state.logs
    .filter((log) => !active || log.sessionId === active.id)
    .map((log) => [log.timestamp.toISOString(), log.direction, log.peer || "", log.hex || log.text].join(","));
  const blob = new Blob([["time,direction,peer,payload", ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `pulselink-log-${Date.now()}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

els.connectSerialBtn.addEventListener("click", connectSerial);
els.createTcpServerBtn.addEventListener("click", createTcpServerSession);
els.connectAgentBtn.addEventListener("click", connectAgent);
els.listenTcpBtn.addEventListener("click", listenTcpServer);
els.sendBtn.addEventListener("click", sendCurrent);
els.clearLogBtn.addEventListener("click", () => {
  const active = activeSession();
  state.logs = active ? state.logs.filter((log) => log.sessionId !== active.id) : [];
  render();
});
els.exportLogBtn.addEventListener("click", exportLogs);
els.hexViewToggle.addEventListener("change", render);
els.timestampToggle.addEventListener("change", render);
els.sessionList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-session-id]");
  if (!button) return;
  state.activeId = button.dataset.sessionId;
  render();
});
els.protocolTabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-protocol]");
  if (!button) return;
  state.protocol = button.dataset.protocol;
  els.protocolTabs.querySelectorAll("button").forEach((item) => item.classList.toggle("active", item === button));
});
els.quickCommands.addEventListener("click", (event) => {
  const button = event.target.closest("[data-command]");
  if (!button) return;
  els.sendInput.value = button.dataset.command;
  els.hexSendToggle.checked = button.dataset.hex === "true";
});
els.saveCommandBtn.addEventListener("click", () => {
  const value = els.sendInput.value.trim();
  if (!value) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.command = value;
  button.dataset.hex = String(els.hexSendToggle.checked);
  button.textContent = value.length > 18 ? `${value.slice(0, 18)}...` : value;
  els.quickCommands.appendChild(button);
});

render();
