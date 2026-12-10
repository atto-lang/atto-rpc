# Distributed actor state transport v0 (proposal)

Status: protocol design only. Wire format selection and runtime support remain open.

## Canonical envelope

The eventual versioned envelope must carry: protocol version; cluster ID; tenant; namespace; logical actor ID; actor incarnation; operation/method ID; schema ID/version; authenticated principal context; command/request ID; canonical payload digest; ownership epoch; deadline/budget; and bounded payload. Cluster term, actor epoch, incarnation and log index are distinct fields and must not be conflated.

Request identity is scoped by tenant, cluster, namespace, actor ID, incarnation and command ID. The payload digest is computed over canonical semantic request bytes, not transport framing. Reuse of the same identity with a different digest is a conflict. Same identity/same digest is a retry and must return the stored original outcome when available.

## Security boundary

Authenticate the peer before accepting privileged operations. Authorize principal, tenant, namespace, actor and operation independently of routing metadata. Remote references are capabilities with audience, rights, expiry/rotation and revocation semantics. Never treat possession of an actor address as authorization.

Reject replayed or expired capabilities and enforce per-principal/tenant quotas. Do not log bearer credentials or payload secrets. Cryptographic algorithms and key-discovery/rotation mechanisms must be selected from the existing Atto security conventions rather than invented in this proposal.

## Parsing and resource safety

Read and validate the fixed-size frame prefix and declared lengths before allocation. Bound total frame bytes, nested item count/depth, decompression ratio/output, string sizes, payload sizes, queue occupancy and concurrent in-flight requests. Reject integer overflow, truncated frames, duplicate required fields, ambiguous encodings, unknown required fields and invalid canonical encodings. Enforce backpressure and absolute deadlines; do not allow unbounded per-peer queues.

No native object layouts, pointer values, borrowed references or host-endian integers cross the wire. Canonical encoding must be deterministic across supported languages and platforms. Encoding selection remains open pending audit of existing RPC protocol work.

## Outcome and retry semantics

Represent accepted, committed, rejected and outcome-unknown distinctly. Distinguish unavailable, stale ownership epoch, incompatible schema, unauthorized, overloaded, deadline exceeded, idempotency conflict and outcome unknown. A timeout is not proof that a command did not commit. Retry using the exact same scoped command ID and payload digest. The transport does not promise exactly-once delivery; deduplication and durable result retention belong to the state/storage service.

## Acceptance fixtures

Create canonical byte fixtures for C++, Go, Java, Scala, Erlang and Rust only after selecting the encoding. Test cross-language round trips, byte-for-byte canonical equality, version negotiation, unknown optional/required fields, malformed lengths, overflow, truncation, deep nesting, decompression bombs, replayed/expired capabilities, cross-tenant denial, duplicate requests, payload-digest collision, deadline expiry, timeout after commit and bounded queue/backpressure behavior.

## Evidence boundary

This document defines requirements; it does not select or implement a wire encoding, cryptographic profile or transport. Do not claim cross-language compatibility until the exact fixtures execute on each SDK and backend. Keep unsupported features explicit and never silently downgrade authentication, consistency or message bounds.
