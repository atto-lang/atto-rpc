# Receive-only actor RPC: generator integration proposal

Status: DESIGN ONLY. Companion to atto-spec receive-only actor RPC amendment. Does not replace the existing contract graph or experimental host JSON envelope v1; existing public APIs remain unchanged until explicit migration. No production transport or generated-client support is claimed.

## Generator inputs and outputs
Consume a compiler-validated closed receive protocol manifest: nominal actor type, protocol/version, stable operation ID, explicit request variant and typed request/reply schema, delivery mode, capability scope. Internal method inspection can suggest mappings for human review but never publishes an operation. No dynamic method reflection, arbitrary method strings or implicit pub export. The generator emits a client-only wrapper per declared operation (snake_case in Atto), stable schema artifacts using the existing checked contract graph, and a transport-neutral ingress adapter whose sole application delivery primitive is mailbox admission. HTTP/gRPC routes are adapters, not alternate method dispatch. Reply shape and errors derive from the declared message contract.

Illustrative pseudocode:
  account.deposit(amount) -> ask(account_ref, Deposit(amount))
  account.get_balance() -> ask(account_ref, GetBalance())
  ingress(validated_message) -> runtime.admit_data(target, message)
  scheduler -> actor.receive(message)
The final two operations are runtime-owned, not public unguarded hooks.

## Compatibility and rollout
Reuse atto-rpc #7 / legacy oreslang-rpc #16 checked generator work, including canonical field numbers, collision checks and independent parser gates; do not publish untrusted schemas while their byte/depth/output budgets or guest verification are unresolved. Existing JSON v1 method names are not authority and may map to approved receive operation IDs only under a separately versioned compatibility adapter. Do not redefine the wire format in this PR. Reject unknown or reused operation IDs, incompatible schema versions, ambiguous generated names and nonserializable arguments. Cap input, recursion and output; deterministic manifests and artifacts; no implicit defaults on required fields. Keep per-target codec profiles explicit.

## Implementation milestones
- Reviewed manifest schema and canonical ID policy with positive/negative fixtures.
- Checked adapter from manifest to existing ContractBuilder; no unchecked emitter path.
- Generate portable Atto clients first; TypeScript/Rust/Go follow from same schema.
- Compile generated Atto and compare its guest trace to explicit send/ask.
- Integrate authenticated ingress, bounded queues, deadlines and typed settlement under the canonical runtime and directory.
- Verify independent JSON Schema/protobuf/TypeSpec parsers before publication; separately prove backend interoperability.

## Acceptance
Positive: approved Deposit and GetBalance operations produce deterministic wrappers; ingress delivers typed DATA to receive. Negative: undeclared/public method, lifecycle, state accessor, ambiguous IDs, mismatched schema, disallowed payload and unknown operation never produce an admitted operation. Generator cannot export even a public helper absent from the explicit receive manifest. No direct source-method server dispatch. Existing RPC/HTTP schema graph regression suite remains required. Current state: no generator code or CI executed for this proposal; dependency #7 remains open and must be reconciled before implementation.
