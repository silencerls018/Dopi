import fs from 'node:fs'
import path from 'node:path'
import { applyBinImageMigration, migrationSummary, planBinImageMigration } from './lib/binImageMigration'

const args = process.argv.slice(2)
const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
const directory = option('--projects-dir')
const single = option('--project')
if (!directory && !single) throw new Error('Specify --projects-dir <directory> or --project <root>; defaults to dry run')
const roots = single ? [path.resolve(single)] : fs.readdirSync(directory!, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
  .map(entry => path.join(directory!, entry.name)).filter(root => fs.existsSync(path.join(root, '.oxlyc/project.json')))
const plan = planBinImageMigration(roots, new Set((option('--skip-ids') ?? '').split(',').filter(Boolean)))
console.log(JSON.stringify(migrationSummary(plan), null, 2))
if (args.includes('--apply')) {
  const backup = option('--backup')
  if (!backup || !args.includes('--projects-closed')) throw new Error('--apply requires --backup <new directory> and --projects-closed')
  applyBinImageMigration(plan, backup)
  console.log(`Migration complete. Verified backups: ${path.resolve(backup)}`)
}
