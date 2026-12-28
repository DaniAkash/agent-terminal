import { join } from 'node:path'
import {
  renderCompanionTokenCss,
  renderDesktopTokenCss,
} from '../src/tokens/tokens.css'

const root = join(import.meta.dir, '..', '..', '..')

await Bun.write(
  join(root, 'apps/desktop/src/tokens.generated.css'),
  renderDesktopTokenCss(),
)
await Bun.write(
  join(root, 'apps/companion/tokens.generated.css'),
  renderCompanionTokenCss(),
)
