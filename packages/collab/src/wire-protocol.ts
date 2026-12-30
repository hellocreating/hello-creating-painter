// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

/**
 * TypeScript codec for `potatoblock-dev/pb-WS-Relay` wire-protocol v1.
 * Must stay byte-for-byte identical to `pb-WS-Relay/docs/wire-protocol-v1.md`.
 */

export const PROTOCOL_VERSION = 1;
export const HEADER_LEN = 8;
export const FLAG_BROADCAST = 0x01;
export const MAX_PAYLOAD_BYTES = 256 * 1024;

export const FrameType = {
  CreateRoom: 0x01,
  JoinRoom: 0x02,
  RelayUnicast: 0x03,
  RelayBroadcast: 0x04,
  KickPeer: 0x05,
  TransferHost: 0x06,
  Ping: 0x07,
  ResumeHost: 0x08,

  RoomCreated: 0x81,
  RoomJoined: 0x82,
  RelayMessage: 0x83,
  PeerJoined: 0x84,
  PeerLeft: 0x85,
  HostGraceStarted: 0x86,
  HostResumed: 0x87,
  HostMigrated: 0x88,
  Pong: 0x89,
  Error: 0x8f,
} as const;

export type FrameTypeValue = (typeof FrameType)[keyof typeof FrameType];

export const ErrorCode = {
  UnsupportedVersion: 1,
  MalformedFrame: 2,
  FrameTooLarge: 3,
  RateLimited: 4,
  NotInRoom: 5,
  AlreadyInRoom: 6,
  RoomNotFound: 7,
  RoomFull: 8,
  InvalidPasscode: 9,
  PermissionDenied: 10,
  PeerNotFound: 11,
} as const;

export interface RelayFrame {
  frameType: FrameTypeValue;
  flags: number;
  peerId: number;
  payload: Uint8Array;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Encodes a `RelayFrame` into the frozen 8-byte big-endian header + payload buffer. */
export function encodeRelayFrame(frame: RelayFrame): Uint8Array {
  const out = new Uint8Array(HEADER_LEN + frame.payload.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out[0] = PROTOCOL_VERSION;
  out[1] = frame.frameType;
  out[2] = frame.flags & 0xff;
  out[3] = 0;
  view.setUint32(4, frame.peerId >>> 0, false);
  out.set(frame.payload, HEADER_LEN);
  return out;
}

/** Decodes a raw binary WebSocket message into a `RelayFrame`. */
export function decodeRelayFrame(raw: Uint8Array): RelayFrame {
  if (raw.byteLength < HEADER_LEN) {
    throw new Error("wire-protocol v1: frame shorter than 8 bytes");
  }
  if (raw[0] !== PROTOCOL_VERSION) {
    throw new Error(`wire-protocol v1: unsupported version ${raw[0]}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  return {
    frameType: raw[1] as FrameTypeValue,
    flags: raw[2]!,
    peerId: view.getUint32(4, false),
    payload: raw.subarray(HEADER_LEN),
  };
}

/** Encodes a UTF-8 JSON object for control frames (`CreateRoom`, `JoinRoom`, `ResumeHost`). */
export function encodeJsonPayload(value: unknown): Uint8Array {
  return textEncoder.encode(JSON.stringify(value));
}

/** Decodes a UTF-8 JSON control frame payload. */
export function decodeJsonPayload<T>(payload: Uint8Array): T {
  return JSON.parse(textDecoder.decode(payload)) as T;
}

/** Decodes a UTF-8 error message payload. */
export function decodeTextPayload(payload: Uint8Array): string {
  return textDecoder.decode(payload);
}
