// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * WebSocket transport implementing `pb-WS-Relay` wire-protocol v1.
 */

import {
  decodeJsonPayload,
  decodeRelayFrame,
  decodeTextPayload,
  encodeJsonPayload,
  encodeRelayFrame,
  FLAG_BROADCAST,
  FrameType,
} from "../wire-protocol";
import type {
  CollabTransport,
  RoomCreatedInfo,
  RoomJoinedInfo,
  TransportHandlers,
} from "./types";

const PING_INTERVAL_MS = 5000;

/** Connects to a `pb-WS-Relay` server using binary frames and periodic RTT pings. */
export class WsRelayTransport implements CollabTransport {
  readonly kind = "WS" as const;
  private ws: WebSocket | null = null;
  private handlers: TransportHandlers = {};
  private pingTimer: number | null = null;

  /** Opens a WebSocket connection to `url` and attaches protocol handlers. */
  connect(url: string, handlers: TransportHandlers): Promise<void> {
    this.close();
    this.handlers = handlers;
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.binaryType = "arraybuffer";
      let settled = false;

      socket.onopen = () => {
        settled = true;
        this.ws = socket;
        this.startPingLoop();
        this.handlers.onOpen?.();
        resolve();
      };

      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("无法连接到中转服务器"));
        }
      };

      socket.onclose = (ev) => {
        this.stopPingLoop();
        if (this.ws === socket) this.ws = null;
        this.handlers.onClose?.(ev.reason || `closed (${ev.code})`);
      };

      socket.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        this.handleBinary(new Uint8Array(ev.data));
      };
    });
  }

  /** Sends a `CreateRoom` control frame. */
  createRoom(maxPeers = 8, passcodeHash?: string): void {
    const body: Record<string, unknown> = { max_peers: maxPeers };
    if (passcodeHash) body.passcode_hash = passcodeHash;
    this.sendFrame(FrameType.CreateRoom, 0, encodeJsonPayload(body));
  }

  /** Sends a `JoinRoom` control frame using invite credentials. */
  joinRoom(roomId: string, joinToken: string, passcodeHash?: string): void {
    const body: Record<string, unknown> = { room_id: roomId, join_token: joinToken };
    if (passcodeHash) body.passcode_hash = passcodeHash;
    this.sendFrame(FrameType.JoinRoom, 0, encodeJsonPayload(body));
  }

  /** Sends a `ResumeHost` control frame during the 30s disconnect grace period. */
  resumeHost(roomId: string, resumeToken: string): void {
    this.sendFrame(
      FrameType.ResumeHost,
      0,
      encodeJsonPayload({ room_id: roomId, resume_token: resumeToken }),
    );
  }

  /** Sends an opaque payload to one target peer. */
  sendUnicast(targetPeerId: number, payload: Uint8Array): void {
    this.sendFrame(FrameType.RelayUnicast, targetPeerId, payload);
  }

  /** Broadcasts an opaque payload to all other peers in the room. */
  sendBroadcast(payload: Uint8Array): void {
    this.sendFrame(FrameType.RelayBroadcast, 0, payload);
  }

  /** Host-only: removes `targetPeerId` from the room. */
  kickPeer(targetPeerId: number): void {
    this.sendFrame(FrameType.KickPeer, targetPeerId, new Uint8Array(0));
  }

  /** Host-only: transfers host authority to `targetPeerId`. */
  transferHost(targetPeerId: number): void {
    this.sendFrame(FrameType.TransferHost, targetPeerId, new Uint8Array(0));
  }

  /** Closes the WebSocket cleanly and stops keepalive pings. */
  close(): void {
    this.stopPingLoop();
    if (this.ws) {
      try {
        this.ws.close(1000, "client leave");
      } catch {
        // Ignore already-closed socket.
      }
      this.ws = null;
    }
  }

  /** Serializes and writes one wire-protocol v1 frame if the socket is open. */
  private sendFrame(frameType: number, peerId: number, payload: Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const raw = encodeRelayFrame({
      frameType: frameType as typeof FrameType.Ping,
      flags: 0,
      peerId,
      payload,
    });
    this.ws.send(raw);
  }

  /** Decodes an inbound server frame and dispatches to the registered callbacks. */
  private handleBinary(raw: Uint8Array): void {
    let frame;
    try {
      frame = decodeRelayFrame(raw);
    } catch {
      return;
    }

    switch (frame.frameType) {
      case FrameType.RoomCreated:
        this.handlers.onRoomCreated?.(decodeJsonPayload<RoomCreatedInfo>(frame.payload));
        break;
      case FrameType.RoomJoined:
        this.handlers.onRoomJoined?.(decodeJsonPayload<RoomJoinedInfo>(frame.payload));
        break;
      case FrameType.RelayMessage:
        this.handlers.onMessage?.(
          frame.peerId,
          frame.payload,
          (frame.flags & FLAG_BROADCAST) !== 0,
        );
        break;
      case FrameType.PeerJoined:
        this.handlers.onPeerJoined?.(frame.peerId);
        break;
      case FrameType.PeerLeft:
        this.handlers.onPeerLeft?.(frame.peerId);
        break;
      case FrameType.HostGraceStarted: {
        const info = decodeJsonPayload<{ grace_secs: number }>(frame.payload);
        this.handlers.onHostGraceStarted?.(frame.peerId, info.grace_secs);
        break;
      }
      case FrameType.HostResumed:
        this.handlers.onHostResumed?.(frame.peerId);
        break;
      case FrameType.HostMigrated:
        this.handlers.onHostMigrated?.(frame.peerId);
        break;
      case FrameType.Pong: {
        if (frame.payload.byteLength === 8) {
          const sentMs = new DataView(
            frame.payload.buffer,
            frame.payload.byteOffset,
            8,
          ).getFloat64(0, false);
          const rtt = Math.max(1, Math.round(performance.now() - sentMs));
          this.handlers.onRtt?.(rtt);
        }
        break;
      }
      case FrameType.Error:
        this.handlers.onError?.(frame.flags, decodeTextPayload(frame.payload));
        break;
    }
  }

  /** Starts periodic RTT measurement pings. */
  private startPingLoop(): void {
    this.stopPingLoop();
    const sendPing = () => {
      const buf = new Uint8Array(8);
      new DataView(buf.buffer).setFloat64(0, performance.now(), false);
      this.sendFrame(FrameType.Ping, 0, buf);
    };
    sendPing();
    this.pingTimer = window.setInterval(sendPing, PING_INTERVAL_MS);
  }

  /** Clears the periodic ping timer. */
  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
