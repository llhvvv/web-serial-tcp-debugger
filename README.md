# PulseLink 网页串口 / TCP 调试台

这是一个面向串口与 TCP 服务端调试的前端原型。当前实现：

- Web Serial 串口连接、接收、发送
- 文本 / HEX 显示与发送
- TCP Server 会话界面
- 本地 Agent WebSocket 协议预留
- 会话列表、客户端列表、日志导出、快捷命令

## 运行

串口功能需要在 `localhost` 或 HTTPS 下访问。当前机器没有检测到 Node.js，可以直接用 Python 启动本地静态服务：

```powershell
python -m http.server 8080
```

然后打开：

```text
http://localhost:8080
```

## TCP 服务端说明

浏览器不能直接监听原生 TCP 端口，所以 TCP Server 能力需要本地 Agent。本项目已提供一个 Python 标准库版本：

```powershell
python local_agent.py
```

启动后前端连接：

```text
ws://127.0.0.1:17321
```

架构如下：

```text
Web UI <-> WebSocket <-> Local Agent <-> TCP Server Socket
```
后续如果要产品化，建议再用 Go、Rust 或 Tauri 重写 Agent。前端消息协议如下：

```json
{
  "type": "tcpServer.listen",
  "requestId": "req-1",
  "channelId": "tcp-server-1",
  "payload": {
    "host": "0.0.0.0",
    "port": 502
  }
}
```

发送数据：

```json
{
  "type": "channel.send",
  "channelId": "tcp-server-1",
  "target": {
    "mode": "broadcast"
  },
  "encoding": "hex",
  "data": "01 03 00 00 00 02"
}
```

接收数据：

```json
{
  "type": "channel.data",
  "channelId": "tcp-server-1",
  "peerId": "client-1",
  "data": "01 03 04 00 01 00 02"
}
```
