import {
  NODE_RUNTIME_PIN,
  nodeRuntimeExecutablePath,
  nodeRuntimeReleaseUrl,
  pinnedNodeRuntimeAsset
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'

// Only immutable Node bytes belong in the image. SSH pairing and server slots stay per VM.
const target = 'linux-x64-glibc'
const pin = pinnedNodeRuntimeAsset(target)
const member = nodeRuntimeExecutablePath(target, pin.archive)
const url = nodeRuntimeReleaseUrl(pin.source, pin.archive)
const command = `set -euo pipefail
test "$(uname -m)" = x86_64
test "$(id -un)" = tenki
dir="$HOME/.orca-remote/runtimes/node-${pin.executableSha256}"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
curl --fail --silent --show-error --location --proto '=https' --max-time 180 --output node.tar.gz '${url}'
echo '${pin.archiveSha256}  node.tar.gz' | sha256sum --check --status
tar -xzf node.tar.gz '${member}'
echo '${pin.executableSha256}  ${member}' | sha256sum --check --status
test "$(./${member} --version)" = 'v${NODE_RUNTIME_PIN.version}'
install -Dm755 '${member}' "$dir/bin/node"
touch "$dir/.verified"`

process.stdout.write(JSON.stringify([{ name: 'ssh-node', command }]))
