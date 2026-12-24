'use strict'
// After building the public Windows app, set DOPI_HERMES_BUNDLE_DIR to the
// signed release.json and runtime.tar.gz directory. Use electron-builder
// --win --x64 --config scripts/packaging/with-hermes-bundle.cjs --publish never.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { build, version } = require('../../package.json')
const { verifyReleaseEnvelope } = require('../../dist-electron/ai/hermes/portable/manifest.js')
const { portableReleasePolicy, PORTABLE_BUNDLE_POLICY, portableArchiveUrl } = require('../../dist-electron/ai/hermes/portable/config.js')

const directory = process.env.DOPI_HERMES_BUNDLE_DIR
if (build.appId !== 'com.oxlyc.app' || process.platform !== 'win32' || process.arch !== 'x64') {
  throw Error('This bundle is for the public Windows x64 installer.')
}
if (!directory || !path.isAbsolute(directory) || fs.lstatSync(directory).isSymbolicLink()) {
  throw Error('Expected an absolute DOPI_HERMES_BUNDLE_DIR directory.')
}
const metadata = path.join(directory, 'release.json')
const archive = path.join(directory, 'runtime.tar.gz')
const info = fs.lstatSync(metadata)
if (!info.isFile() || info.size > 18 * 1024 ** 2) throw Error('Invalid Hermes release metadata.')
const release = verifyReleaseEnvelope(fs.readFileSync(metadata), {
  ...portableReleasePolicy(version), ...PORTABLE_BUNDLE_POLICY,
})
portableArchiveUrl('cnb', release)
const stat = fs.lstatSync(archive)
if (!stat.isFile() || stat.size !== release.archive.size) throw Error('Invalid Hermes archive size.')
const hash = crypto.createHash('sha256')
const buffer = Buffer.alloc(1024 ** 2)
const fd = fs.openSync(archive, 'r')
try {
  for (;;) {
    const bytes = fs.readSync(fd, buffer)
    if (!bytes) break
    hash.update(buffer.subarray(0, bytes))
  }
} finally { fs.closeSync(fd) }
if (hash.digest('hex') !== release.archive.sha256) throw Error('Invalid Hermes archive checksum.')

module.exports = {
  ...build,
  extraResources: [...build.extraResources, {
    from: directory, to: 'hermes-bundle', filter: ['release.json', 'runtime.tar.gz'],
  }],
}
