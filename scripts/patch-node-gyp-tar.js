'use strict'

// node-gyp 12 pipes a download into tar.extract(), which in tar 7 returned a
// writable stream. tar 8 extract() is a promise and reads an `input` stream,
// so that pipeline fails with "extract needs input or file". electron-builder
// reaches this through @electron/rebuild. The file-based extract path is unchanged.
const fs = require('fs')
const path = require('path')

const file = path.join(__dirname, '..', 'node_modules', 'node-gyp', 'lib', 'install.js')

if (!fs.existsSync(file)) {
  process.exit(0)
}

const source = fs.readFileSync(file, 'utf8')
const marker = 'input: extracted'

if (source.includes(marker)) {
  process.exit(0)
}

const importLine = "const { Transform, promises: { pipeline } } = require('stream')"
const patchedImport = "const { Transform, PassThrough, promises: { pipeline } } = require('stream')"

const oldPipeline = `            await pipeline(
              res.body,
              // content checksum
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            )`

const newPipeline = `            // tar 8: extract() reads input and returns a promise, not a stream.
            const extracted = new PassThrough()
            const extraction = tar.extract({
              input: extracted,
              strip: 1,
              cwd: tarExtractDir,
              filter: isValid,
              onwarn
            })
            extraction.catch((err) => extracted.destroy(err))
            await Promise.all([
              pipeline(
                res.body,
                // content checksum
                new ShaSum((_, checksum) => {
                  const filename = path.basename(release.tarballUrl).trim()
                  contentShasums[filename] = checksum
                  log.verbose('content checksum', filename, checksum)
                }),
                extracted
              ),
              extraction
            ])`

if (!source.includes(importLine) || !source.includes(oldPipeline)) {
  console.error('node-gyp install.js does not match the tar 7 download path this patch expects.')
  console.error('The tar 8 override is installed, so review node_modules/node-gyp/lib/install.js before packing.')
  process.exit(1)
}

const patched = source.replace(importLine, patchedImport).replace(oldPipeline, newPipeline)
fs.writeFileSync(file, patched)
