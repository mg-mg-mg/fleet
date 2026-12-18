import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

// Build all Soroban contracts for the wasm32v1-none target and print size + SHA-256.
// Uses the caller's environment as-is: any host C linker configured via CC /
// CARGO_TARGET_<triple>_LINKER (needed only for host build scripts) is inherited.
const env: Record<string, string | undefined> = { ...process.env }
env.STELLAR_CLI_VERSION ??= '30.0.1'
env.CARGO_TARGET_DIR = process.cwd() + '/target'

const result = await Bun.$`cargo build --workspace --target wasm32v1-none --release`.env(env).nothrow()
if (result.exitCode !== 0) {
  console.error(result.stderr.toString())
  process.exit(result.exitCode)
}
const names = ['manager', 'vault_v1', 'vault_v2', 'compare_vault']
const hashes = new Set<string>()
for (const name of names) {
  const bytes = await Bun.file('target/wasm32v1-none/release/fleet_' + name + '.wasm').bytes()
  assert(bytes.length > 0, 'empty wasm ' + name)
  const hash = createHash('sha256').update(bytes).digest('hex')
  console.log(name, bytes.length, hash)
  hashes.add(hash)
}
assert.equal(hashes.size, names.length, 'wasm hashes must be distinct')
