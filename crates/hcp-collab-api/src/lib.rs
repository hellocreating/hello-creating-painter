// SPDX-FileCopyrightText: 2026 baitang_bt
//
// SPDX-License-Identifier: MPL-2.0

//! Collaboration API skeleton.
//!
//! Official product code does not ship realtime collab. Plugins or a future
//! official backend may implement [`CollabBackend`]; [`NoopCollab`] is the default.

/// Document mutation event placeholder for future collab subscribers.
#[derive(Clone, Debug)]
pub struct DocumentChange {
    /// Opaque change payload (format TBD when a real backend exists).
    pub payload: String,
}

/// Host hooks that a collab backend may call into.
pub trait CollabHost {
    /// Applies a remote document change locally.
    fn apply_remote_change(&mut self, change: DocumentChange);
}

/// Outbound collaboration surface (send local changes, presence, etc.).
pub trait CollabBackend {
    /// Publishes a local document change (no-op for [`NoopCollab`]).
    fn publish_change(&mut self, change: DocumentChange);
}

/// Default backend: swallows all events; keeps the product offline-first.
#[derive(Default, Debug)]
pub struct NoopCollab;

impl CollabBackend for NoopCollab {
    /// Discards the change so hosts can call publish without a network stack.
    fn publish_change(&mut self, _change: DocumentChange) {}
}
