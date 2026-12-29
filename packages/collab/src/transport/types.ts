// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * Transport abstraction decoupling `CollabSession` from the underlying network
 * path so M1-M5 runs on `WsRelayTransport` and M6 can layer WebRTC P2P cleanly.
 */

export type TransportKind = "WS" | "P2P";

export interface RoomCreatedInfo {
  room_id: string;
  join_token: string;
  resume_token: string;
  peer_id: number;
  host_peer_id: number;
  max_peers: number;
}

export interface RoomJoinedInfo {
  room_id: string;
  peer_id: number;
  host_peer_id: number;
  peers: number[];
  max_peers: number;
}

export interface TransportHandlers {
  onOpen?: () => void;
  onClose?: (reason: string) => void;
  onRoomCreated?: (info: RoomCreatedInfo) => void;
  onRoomJoined?: (info: RoomJoinedInfo) => void;
  onPeerJoined?: (peerId: number) => void;
  onPeerLeft?: (peerId: number) => void;
  onHostGraceStarted?: (hostPeerId: number, graceSecs: number) => void;
  onHostResumed?: (hostPeerId: number) => void;
  onHostMigrated?: (newHostPeerId: number) => void;
  onMessage?: (senderPeerId: number, payload: Uint8Array, broadcast: boolean) => void;
  onRtt?: (rttMs: number) => void;
  onError?: (code: number, message: string) => void;
}

export interface CollabTransport {
  readonly kind: TransportKind;
  connect(url: string, handlers: TransportHandlers): Promise<void>;
  createRoom(maxPeers?: number, passcodeHash?: string): void;
  joinRoom(roomId: string, joinToken: string, passcodeHash?: string): void;
  resumeHost(roomId: string, resumeToken: string): void;
  sendUnicast(targetPeerId: number, payload: Uint8Array): void;
  sendBroadcast(payload: Uint8Array): void;
  kickPeer(targetPeerId: number): void;
  transferHost(targetPeerId: number): void;
  close(): void;
}
