// Copies the repo's docs/assets into static/ so rendered docs can show their
// images while docs/ stays the only copy in git. Masters (*.source.*) are skipped.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const from = resolve(import.meta.dir, '../../../docs/assets')
const to = resolve(import.meta.dir, '../static/docs/assets')

rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
if (existsSync(from)) {
  for (const file of readdirSync(from)) {
    if (file.includes('.source.')) continue
    cpSync(join(from, file), join(to, file))
  }
}
