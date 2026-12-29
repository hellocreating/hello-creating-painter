// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Reactive Tea-Drawing (茶绘) room state machine & application-level message envelope.
 * Runs inside the official optional `@hcp/collab` plugin package.
 */

import { reactive } from "vue";
import { getCollabDisplayName, getCollabRelayUrl } from "../settings";
import { WsRelayTransport } from "../transport/ws-transport";
import type { CollabTransport, TransportKind } from "../transport/types";

export const AppMsg = {
  PeerHello: 0x01,
  CursorPreview: 0x02,
  TilePatchCommit: 0x03,
  LayerAssign: 0x04,
  QuickBubble: 0x05,
  LayerTransferRequest: 0x06,
} as const;

const PEER_COLORS = [
  "#3b82f6",
  "#ec4899",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#06b6d4",
  "#ef4444",
  "#84cc16",
];

export interface RemotePeer {
  peerId: number;
  name: string;
  color: string;
  isHost: boolean;
  /** Normalized canvas cursor position `[0..1]`, null if not yet seen. */
  cursorX: number | null;
  cursorY: number | null;
  drawing: boolean;
  lastActiveAt: number;
  previewPoints: Array<{ x: number; y: number }>;
  previewColor: string;
}

export interface FloatingBubble {
  id: number;
  peerId: number;
  senderName: string;
  text: string;
  x: number;
  y: number;
}

export interface LayerGuardHint {
  layerId: string;
  ownerPeerId: number;
  ownerName: string;
}

export interface CollabState {
  status: "idle" | "connecting" | "live" | "host_grace";
  roomId: string;
  joinToken: string;
  resumeToken: string;
  localPeerId: number;
  hostPeerId: number;
  maxPeers: number;
  rttMs: number | null;
  transportKind: TransportKind;
  graceRemainingSecs: number;
  errorText: string;
  peers: RemotePeer[];
  bubbles: FloatingBubble[];
  layerGuard: LayerGuardHint | null;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Wraps an app message type byte + JSON/binary payload into a single opaque buffer. */
function packAppMsg(kind: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + body.byteLength);
  out[0] = kind;
  out.set(body, 1);
  return out;
}

/** Picks a deterministic accent color for a peer ID. */
export function colorForPeer(peerId: number): string {
  return PEER_COLORS[(Math.max(1, peerId) - 1) % PEER_COLORS.length]!;
}

/** Manages one active Tea-Drawing session and exposes Vue-reactive UI state. */
export class CollabSession {
  readonly state: CollabState = reactive({
    status: "idle",
    roomId: "",
    joinToken: "",
    resumeToken: "",
    localPeerId: 0,
    hostPeerId: 0,
    maxPeers: 8,
    rttMs: null,
    transportKind: "WS",
    graceRemainingSecs: 0,
    errorText: "",
    peers: [],
    bubbles: [],
    layerGuard: null,
  });

  private transport: CollabTransport | null = null;
  private graceInterval: number | null = null;
  private nextBubbleId = 1;
  private lastCursorSentAt = 0;
  private onRemoteTilePatch: ((bytes: Uint8Array) => void) | null = null;
  private onLayerOwnerChanged: ((layerId: string, ownerPeerId: number) => void) | null = null;

  /** Registers kernel bridge callbacks for inbound authoritative tile patches and layer ownership. */
  setKernelHooks(hooks: {
    onRemoteTilePatch?: (bytes: Uint8Array) => void;
    onLayerOwnerChanged?: (layerId: string, ownerPeerId: number) => void;
  }): void {
    this.onRemoteTilePatch = hooks.onRemoteTilePatch ?? null;
    this.onLayerOwnerChanged = hooks.onLayerOwnerChanged ?? null;
  }

  /** Builds a shareable invite URL containing `#collab=<roomId>:<joinToken>`. */
  inviteUrl(): string {
    if (!this.state.roomId || !this.state.joinToken) return "";
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}#collab=${this.state.roomId}:${this.state.joinToken}`;
  }

  /** Creates a new private Tea-Drawing room as host. */
  async createRoom(maxPeers = 8, passcode?: string): Promise<void> {
    this.leaveRoom();
    this.state.status = "connecting";
    this.state.errorText = "";
    const transport = new WsRelayTransport();
    this.transport = transport;
    try {
      await transport.connect(getCollabRelayUrl(), this.buildHandlers());
      transport.createRoom(maxPeers, passcode ? await sha256Hex(passcode) : undefined);
    } catch (err) {
      this.state.status = "idle";
      this.state.errorText = err instanceof Error ? err.message : "建房失败";
    }
  }

  /** Joins an existing private room using `roomId` and `joinToken`. */
  async joinRoom(roomId: string, joinToken: string, passcode?: string): Promise<void> {
    this.leaveRoom();
    this.state.status = "connecting";
    this.state.errorText = "";
    this.state.joinToken = joinToken;
    const transport = new WsRelayTransport();
    this.transport = transport;
    try {
      await transport.connect(getCollabRelayUrl(), this.buildHandlers());
      transport.joinRoom(
        roomId.trim().toUpperCase(),
        joinToken.trim(),
        passcode ? await sha256Hex(passcode) : undefined,
      );
    } catch (err) {
      this.state.status = "idle";
      this.state.errorText = err instanceof Error ? err.message : "加入失败";
    }
  }

  /** Leaves the active room and resets all collab runtime state. */
  leaveRoom(): void {
    this.clearGraceTimer();
    this.transport?.close();
    this.transport = null;
    this.state.status = "idle";
    this.state.roomId = "";
    this.state.joinToken = "";
    this.state.resumeToken = "";
    this.state.localPeerId = 0;
    this.state.hostPeerId = 0;
    this.state.rttMs = null;
    this.state.graceRemainingSecs = 0;
    this.state.peers = [];
    this.state.bubbles = [];
    this.state.layerGuard = null;
  }

  /** Broadcasts a throttled (30Hz) cursor & lightweight preview point during stroke. */
  broadcastCursor(x: number, y: number, drawing: boolean, color: string): void {
    if (this.state.status !== "live" || !this.transport) return;
    const now = performance.now();
    if (drawing && now - this.lastCursorSentAt < 33) return;
    this.lastCursorSentAt = now;
    const payload = enc.encode(JSON.stringify({ x, y, drawing, color }));
    this.transport.sendBroadcast(packAppMsg(AppMsg.CursorPreview, payload));
  }

  /** Broadcasts an authoritative binary 64×64 `TilePatch` commit produced by `hcp-wasm`. */
  broadcastTilePatch(patchBytes: Uint8Array): void {
    if (this.state.status !== "live" || !this.transport || patchBytes.byteLength === 0) return;
    this.transport.sendBroadcast(packAppMsg(AppMsg.TilePatchCommit, patchBytes));
  }

  /** Broadcasts a preset 2-second quick-reaction bubble (`👍`, `换层`, `等等`, `保存`). */
  sendQuickBubble(text: string): void {
    if (this.state.status !== "live" || !this.transport) return;
    const name = getCollabDisplayName();
    this.pushBubble(this.state.localPeerId, name, text, 0.5, 0.35);
    const payload = enc.encode(JSON.stringify({ name, text, x: 0.5, y: 0.35 }));
    this.transport.sendBroadcast(packAppMsg(AppMsg.QuickBubble, payload));
  }

  /** Shows the bottom layer-guard toast when the local peer touches someone else's layer. */
  notifyLayerBlocked(layerId: string, ownerPeerId: number): void {
    const peer = this.state.peers.find((p) => p.peerId === ownerPeerId);
    this.state.layerGuard = {
      layerId,
      ownerPeerId,
      ownerName: peer?.name || `成员 #${ownerPeerId}`,
    };
  }

  /** Sends a polite layer transfer request to `ownerPeerId` and clears the toast. */
  requestLayerTransfer(layerId: string, ownerPeerId: number): void {
    if (!this.transport) return;
    const payload = enc.encode(
      JSON.stringify({ layerId, fromName: getCollabDisplayName() }),
    );
    this.transport.sendUnicast(ownerPeerId, packAppMsg(AppMsg.LayerTransferRequest, payload));
    this.state.layerGuard = null;
    this.pushBubble(this.state.localPeerId, "系统", "已发送图层移交请求", 0.5, 0.85);
  }

  /** Host-only: transfers host authority to another peer. */
  transferHost(targetPeerId: number): void {
    this.transport?.transferHost(targetPeerId);
  }

  /** Host-only: kicks a peer from the room. */
  kickPeer(targetPeerId: number): void {
    this.transport?.kickPeer(targetPeerId);
  }

  /** Builds transport callbacks bound to this session instance. */
  private buildHandlers() {
    return {
      onRoomCreated: (info: {
        room_id: string;
        join_token: string;
        resume_token: string;
        peer_id: number;
        host_peer_id: number;
        max_peers: number;
      }) => {
        this.state.status = "live";
        this.state.roomId = info.room_id;
        this.state.joinToken = info.join_token;
        this.state.resumeToken = info.resume_token;
        this.state.localPeerId = info.peer_id;
        this.state.hostPeerId = info.host_peer_id;
        this.state.maxPeers = info.max_peers;
        this.state.peers = [
          {
            peerId: info.peer_id,
            name: getCollabDisplayName(),
            color: colorForPeer(info.peer_id),
            isHost: true,
            cursorX: null,
            cursorY: null,
            drawing: false,
            lastActiveAt: Date.now(),
            previewPoints: [],
            previewColor: colorForPeer(info.peer_id),
          },
        ];
      },
      onRoomJoined: (info: {
        room_id: string;
        peer_id: number;
        host_peer_id: number;
        peers: number[];
        max_peers: number;
      }) => {
        this.state.status = "live";
        this.state.roomId = info.room_id;
        this.state.localPeerId = info.peer_id;
        this.state.hostPeerId = info.host_peer_id;
        this.state.maxPeers = info.max_peers;
        this.state.peers = info.peers.map((pid) => ({
          peerId: pid,
          name: pid === info.peer_id ? getCollabDisplayName() : `画师 #${pid}`,
          color: colorForPeer(pid),
          isHost: pid === info.host_peer_id,
          cursorX: null,
          cursorY: null,
          drawing: false,
          lastActiveAt: Date.now(),
          previewPoints: [],
          previewColor: colorForPeer(pid),
        }));
        this.broadcastHello();
      },
      onPeerJoined: (peerId: number) => {
        if (!this.state.peers.some((p) => p.peerId === peerId)) {
          this.state.peers.push({
            peerId,
            name: `画师 #${peerId}`,
            color: colorForPeer(peerId),
            isHost: peerId === this.state.hostPeerId,
            cursorX: null,
            cursorY: null,
            drawing: false,
            lastActiveAt: Date.now(),
            previewPoints: [],
            previewColor: colorForPeer(peerId),
          });
        }
        this.broadcastHello();
      },
      onPeerLeft: (peerId: number) => {
        this.state.peers = this.state.peers.filter((p) => p.peerId !== peerId);
      },
      onHostGraceStarted: (_hostPeerId: number, graceSecs: number) => {
        this.state.status = "host_grace";
        this.state.graceRemainingSecs = graceSecs;
        this.clearGraceTimer();
        this.graceInterval = window.setInterval(() => {
          if (this.state.graceRemainingSecs > 0) this.state.graceRemainingSecs -= 1;
        }, 1000);
      },
      onHostResumed: (hostPeerId: number) => {
        this.clearGraceTimer();
        this.state.hostPeerId = hostPeerId;
        this.state.status = "live";
        this.state.graceRemainingSecs = 0;
      },
      onHostMigrated: (newHostPeerId: number) => {
        this.clearGraceTimer();
        this.state.hostPeerId = newHostPeerId;
        this.state.status = "live";
        this.state.graceRemainingSecs = 0;
        for (const peer of this.state.peers) {
          peer.isHost = peer.peerId === newHostPeerId;
        }
      },
      onMessage: (senderPeerId: number, payload: Uint8Array) => {
        this.handleAppMessage(senderPeerId, payload);
      },
      onRtt: (rttMs: number) => {
        this.state.rttMs = rttMs;
      },
      onError: (_code: number, message: string) => {
        this.state.errorText = message;
      },
      onClose: () => {
        if (this.state.status !== "idle") {
          this.state.errorText = "与中转服务器的连接已断开";
          this.state.status = "idle";
        }
      },
    };
  }

  /** Announces local display name to other room members. */
  private broadcastHello(): void {
    if (!this.transport) return;
    const payload = enc.encode(JSON.stringify({ name: getCollabDisplayName() }));
    this.transport.sendBroadcast(packAppMsg(AppMsg.PeerHello, payload));
  }

  /** Dispatches an inbound app-level payload from `senderPeerId`. */
  private handleAppMessage(senderPeerId: number, raw: Uint8Array): void {
    if (raw.byteLength < 1) return;
    const kind = raw[0];
    const body = raw.subarray(1);
    const peer = this.state.peers.find((p) => p.peerId === senderPeerId);

    if (kind === AppMsg.PeerHello && peer) {
      try {
        const data = JSON.parse(dec.decode(body)) as { name?: string };
        if (data.name) peer.name = data.name.slice(0, 16);
      } catch {
        // Ignore malformed peer hello.
      }
      return;
    }

    if (kind === AppMsg.CursorPreview && peer) {
      try {
        const data = JSON.parse(dec.decode(body)) as {
          x: number;
          y: number;
          drawing: boolean;
          color?: string;
        };
        peer.cursorX = data.x;
        peer.cursorY = data.y;
        peer.drawing = data.drawing;
        peer.lastActiveAt = Date.now();
        if (data.color) peer.previewColor = data.color;
        if (data.drawing) {
          peer.previewPoints.push({ x: data.x, y: data.y });
          if (peer.previewPoints.length > 64) peer.previewPoints.shift();
        } else {
          peer.previewPoints = [];
        }
      } catch {
        // Ignore malformed cursor frame.
      }
      return;
    }

    if (kind === AppMsg.TilePatchCommit) {
      if (peer) peer.previewPoints = [];
      this.onRemoteTilePatch?.(body);
      return;
    }

    if (kind === AppMsg.LayerAssign) {
      try {
        const data = JSON.parse(dec.decode(body)) as { layerId: string; ownerPeerId: number };
        this.onLayerOwnerChanged?.(data.layerId, data.ownerPeerId);
      } catch {
        // Ignore malformed layer assign.
      }
      return;
    }

    if (kind === AppMsg.QuickBubble) {
      try {
        const data = JSON.parse(dec.decode(body)) as {
          name?: string;
          text: string;
          x?: number;
          y?: number;
        };
        this.pushBubble(
          senderPeerId,
          data.name || peer?.name || `画师 #${senderPeerId}`,
          data.text.slice(0, 24),
          data.x ?? 0.5,
          data.y ?? 0.35,
        );
      } catch {
        // Ignore malformed bubble.
      }
      return;
    }

    if (kind === AppMsg.LayerTransferRequest) {
      try {
        const data = JSON.parse(dec.decode(body)) as { layerId: string; fromName: string };
        this.pushBubble(
          senderPeerId,
          data.fromName,
          `请求移交图层 ${data.layerId}`,
          0.5,
          0.25,
        );
      } catch {
        // Ignore malformed transfer request.
      }
    }
  }

  /** Appends a 2-second auto-fading quick bubble on the canvas overlay. */
  private pushBubble(
    peerId: number,
    senderName: string,
    text: string,
    x: number,
    y: number,
  ): void {
    const id = this.nextBubbleId++;
    this.state.bubbles.push({ id, peerId, senderName, text, x, y });
    window.setTimeout(() => {
      this.state.bubbles = this.state.bubbles.filter((b) => b.id !== id);
    }, 2200);
  }

  /** Stops the host grace countdown timer if active. */
  private clearGraceTimer(): void {
    if (this.graceInterval !== null) {
      window.clearInterval(this.graceInterval);
      this.graceInterval = null;
    }
  }
}

/** Computes a lowercase SHA-256 hex digest for optional room passcodes. */
async function sha256Hex(input: string): Promise<string> {
  const bytes = enc.encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Shared singleton session instance for the mounted board view. */
export const collabSession = new CollabSession();
