// In-app update (#164), pure part: which release asset each install gets and
// how it is installed, checksum parsing, version order, macOS bundle paths.
import assert from 'node:assert/strict'
import {
  compareVersions,
  DEFAULT_MIRRORS,
  digestSha256,
  downloadSources,
  rankSources,
  macBundlePath,
  macBundleReplaceable,
  parseChecksums,
  pickUpdateAsset,
  plistVersion,
  plistMinimumSystem,
  systemBelow,
  windowsInstallerArgs,
  windowsInstallerSpawnOptions
} from '../src/main/update-core.js'

const names = [
  'horse-0.13.257-x86_64.pkg.tar.xz', 'HorseMD-0.13.257-android.apk',
  'HorseMD-0.13.257-arm64-mac.zip', 'HorseMD-0.13.257-arm64-mac.zip.blockmap', 'HorseMD-0.13.257-arm64.dmg',
  'HorseMD-0.13.257-mac.zip', 'HorseMD-0.13.257.dmg', 'HorseMD-Setup-0.13.257.exe', 'HorseMD-Setup-0.13.257.exe.blockmap',
  'horse_0.13.257_amd64.deb', 'latest.yml', 'latest-mac.yml', 'SHA256SUMS.txt'
]
const assets = names.map((name) => ({ name, url: `https://example.com/${name}`, size: 1 }))
const pick = (opts) => {
  const r = pickUpdateAsset({ assets, version: '0.13.257', ...opts })
  return r && [r.asset.name, r.mode]
}

assert.deepEqual(pick({ platform: 'win32', arch: 'x64' }), ['HorseMD-Setup-0.13.257.exe', 'install'])
assert.deepEqual(pick({ platform: 'win32', arch: 'arm64' }), ['HorseMD-Setup-0.13.257.exe', 'install'])
assert.deepEqual(pick({ platform: 'darwin', arch: 'arm64', macWritable: true }), ['HorseMD-0.13.257-arm64-mac.zip', 'install'])
assert.deepEqual(pick({ platform: 'darwin', arch: 'x64', macWritable: true }), ['HorseMD-0.13.257-mac.zip', 'install'])
// Not replaceable in place (read-only, disk image, translocated): the dmg is opened.
assert.deepEqual(pick({ platform: 'darwin', arch: 'arm64', macWritable: false }), ['HorseMD-0.13.257-arm64.dmg', 'open'])
assert.deepEqual(pick({ platform: 'darwin', arch: 'x64', macWritable: false }), ['HorseMD-0.13.257.dmg', 'open'])
assert.deepEqual(pick({ platform: 'linux', arch: 'x64', linuxPackage: 'deb' }), ['horse_0.13.257_amd64.deb', 'reveal'])
assert.deepEqual(pick({ platform: 'linux', arch: 'x64', linuxPackage: 'pacman' }), ['horse-0.13.257-x86_64.pkg.tar.xz', 'reveal'])
// No package for this install → GitHub only.
assert.equal(pick({ platform: 'linux', arch: 'x64', linuxPackage: null }), null)
assert.equal(pick({ platform: 'linux', arch: 'arm64', linuxPackage: 'deb' }), null)
assert.equal(pick({ platform: 'android', arch: 'arm64' }), null)
// Another version's assets, or a malformed version, never match.
assert.equal(pickUpdateAsset({ assets, version: '0.13.258', platform: 'win32', arch: 'x64' }), null)
assert.equal(pickUpdateAsset({ assets, version: '0.13.257.*', platform: 'win32', arch: 'x64' }), null)
assert.equal(pickUpdateAsset({ assets: [{ name: 'HorseMD-Setup-0x13x257.exe' }], version: '0.13.257', platform: 'win32', arch: 'x64' }), null)
assert.deepEqual(pickUpdateAsset({ assets, version: 'v0.13.257', platform: 'win32', arch: 'x64' })?.asset.name, 'HorseMD-Setup-0.13.257.exe')

const sums = parseChecksums('f005a52df1e370f21884b11c6782aa1cc1fdf8025095db38edc370fef4d410fc  horse-0.13.256-x86_64.pkg.tar.xz\r\n6197A8632EA972B1324281406F4BE386DAD60579E21BFC158DA7265C0D9E3C38 *HorseMD-Setup-0.13.256.exe\nnot a line\n')
assert.equal(sums.get('horse-0.13.256-x86_64.pkg.tar.xz'), 'f005a52df1e370f21884b11c6782aa1cc1fdf8025095db38edc370fef4d410fc')
assert.equal(sums.get('HorseMD-Setup-0.13.256.exe'), '6197a8632ea972b1324281406f4be386dad60579e21bfc158da7265c0d9e3c38')
assert.equal(sums.size, 2)

assert.equal(compareVersions('0.13.257', '0.13.256'), 1)
assert.equal(compareVersions('0.13.256', '0.13.256'), 0)
assert.equal(compareVersions('0.13.29', '0.13.256'), -1)
assert.equal(compareVersions('v1.0.0', '0.99.99'), 1)

assert.equal(macBundlePath('/Applications/HorseMD.app/Contents/MacOS/HorseMD'), '/Applications/HorseMD.app')
assert.equal(macBundlePath('/Users/a/My Apps/HorseMD.app/Contents/MacOS/HorseMD'), '/Users/a/My Apps/HorseMD.app')
assert.equal(macBundlePath('/usr/bin/node'), null)
assert.equal(macBundleReplaceable('/Applications/HorseMD.app'), true)
assert.equal(macBundleReplaceable('/Volumes/HorseMD 0.13.257/HorseMD.app'), false)
assert.equal(macBundleReplaceable('/private/var/folders/x/AppTranslocation/ABC/d/HorseMD.app'), false)

// Windows: the installer must target the folder of the exe that is running.
// A portable copy under dist\win-unpacked has no registry entry, so without
// /D= NSIS updated (and --force-run opened) a different copy; the next start
// of the original exe showed the old version again.
assert.deepEqual(
  windowsInstallerArgs({ platform: 'win32', execPath: 'C:\\horseMD\\dist\\win-unpacked\\HorseMD.exe', relaunch: true }),
  ['--updated', '/S', '--force-run', '/D=C:\\horseMD\\dist\\win-unpacked']
)
// /D= must be last: NSIS takes everything that follows it as the directory.
assert.equal(windowsInstallerArgs({ platform: 'win32', execPath: 'C:\\x\\HorseMD.exe', relaunch: true }).at(-1), '/D=C:\\x')
assert.deepEqual(
  windowsInstallerArgs({ platform: 'win32', execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\HorseMD\\HorseMD.exe', relaunch: false }),
  ['--updated', '/S', '/D=C:\\Users\\a\\AppData\\Local\\Programs\\HorseMD']
)
// An auto install on quit does not reopen the app.
assert.deepEqual(
  windowsInstallerArgs({ platform: 'win32', execPath: 'D:\\HorseMD\\HorseMD.exe', relaunch: false }),
  ['--updated', '/S', '/D=D:\\HorseMD']
)
assert.deepEqual(windowsInstallerArgs({ platform: 'darwin', execPath: '/Applications/HorseMD.app', relaunch: true }), [])
assert.deepEqual(windowsInstallerArgs({ platform: 'win32', execPath: '', relaunch: true }), ['--updated', '/S', '--force-run'])
// A bare drive root is ignored by NSIS; C:\. names the same folder.
assert.deepEqual(windowsInstallerArgs({ platform: 'win32', execPath: 'C:\\HorseMD.exe', relaunch: true }), ['--updated', '/S', '--force-run', '/D=C:\\.'])
// A quoted /D= is ignored by NSIS: spaces in the folder or installer path
// need verbatim spawning (verified with an NSIS 3.0.4 probe).
assert.equal(windowsInstallerSpawnOptions().windowsVerbatimArguments, true)
assert.equal(windowsInstallerSpawnOptions().detached, true)
assert.equal(windowsInstallerSpawnOptions().stdio, 'ignore')

assert.equal(plistVersion('<dict><key>CFBundleShortVersionString</key>\n\t<string>0.13.257</string></dict>'), '0.13.257')
assert.equal(plistVersion('<dict></dict>'), null)
// Minimum macOS of the new app (Electron 44+ needs macOS 13).
assert.equal(plistMinimumSystem('<dict><key>LSMinimumSystemVersion</key>\n\t<string>13.0</string></dict>'), '13.0')
assert.equal(plistMinimumSystem('<dict></dict>'), null)
assert.equal(systemBelow('12.7.4', '13.0'), true)
assert.equal(systemBelow('11.0', '13.0'), true)
assert.equal(systemBelow('13.0', '13.0'), false)
assert.equal(systemBelow('13', '13.0'), false)
assert.equal(systemBelow('26.5', '13.0'), false)
assert.equal(systemBelow('13.0.1', '13.1'), true)
assert.equal(systemBelow('', '13.0'), false, 'unreadable: never refuse')
assert.equal(systemBelow('12.6', 'abc'), false)

// Download sources: GitHub first, then the mirrors — only for GitHub release
// downloads (any other URL is used as is).
const gh = 'https://github.com/BND-1/horseMD/releases/download/v0.13.257/HorseMD-Setup-0.13.257.exe'
assert.deepEqual(downloadSources(gh).map((x) => x.via), ['direct', ...DEFAULT_MIRRORS.map((m) => new URL(m).host)])
assert.equal(downloadSources(gh)[1].url, DEFAULT_MIRRORS[0] + gh)
assert.deepEqual(downloadSources('https://example.com/x.exe').map((x) => x.via), ['direct'])
assert.deepEqual(downloadSources('https://github.com/BND-1/horseMD/archive/main.zip').map((x) => x.via), ['direct'])
assert.equal(downloadSources('http://127.0.0.1:1/x', ['http://127.0.0.1:2/m/'], { anyUrl: true })[1].url, 'http://127.0.0.1:2/m/http://127.0.0.1:1/x')

// Ranking by measured speed (Windows test PC in China, 2026-10-26: GitHub
// ~11–50 KB/s, ghfast.top ~850 KB/s, gh-proxy.com ~265 KB/s).
const src = (via) => ({ url: via, via })
const order = (probes) => rankSources(probes).map((x) => x.via)
assert.deepEqual(order([
  { source: src('direct'), ok: true, speed: 50e3 },
  { source: src('ghfast.top'), ok: true, speed: 850e3 },
  { source: src('gh-proxy.com'), ok: true, speed: 265e3 }
]), ['ghfast.top', 'gh-proxy.com', 'direct'])
// GitHub is preferred when it is close enough to the fastest (≥ 70 %).
assert.deepEqual(order([
  { source: src('direct'), ok: true, speed: 8e6 },
  { source: src('ghfast.top'), ok: true, speed: 10e6 }
]), ['direct', 'ghfast.top'])
// A failed probe stays as a last resort, in its original order.
assert.deepEqual(order([
  { source: src('direct'), ok: false, speed: 0 },
  { source: src('ghfast.top'), ok: false, speed: 0 },
  { source: src('gh-proxy.com'), ok: true, speed: 1e5 }
]), ['gh-proxy.com', 'direct', 'ghfast.top'])
assert.deepEqual(order([{ source: src('direct'), ok: false, speed: 0 }]), ['direct'])

assert.equal(digestSha256('sha256:AA6F60F734E1A50EDBCCBFEA45EAA5DD6A6930A8587806FFD0E3135D76701A8C'), 'aa6f60f734e1a50edbccbfea45eaa5dd6a6930a8587806ffd0e3135d76701a8c')
assert.equal(digestSha256('sha512:abc'), null)
assert.equal(digestSha256(undefined), null)

console.log('PASS update core: asset per platform / install mode, checksums, versions, macOS bundle paths, download sources (GitHub / mirrors) ranked by speed, asset digests')
