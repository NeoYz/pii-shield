/**
 * Operator migration for encrypted session storage.
 *
 * Usage (from packages/server/api, with the deployment environment loaded):
 *
 *   bun run migrate:sessions -- --verify
 *   bun run migrate:sessions -- --dry-run
 *   bun run migrate:sessions
 *   bun run migrate:sessions -- --batch-size 500
 *
 * The command prints counts only - never a PII value or a ciphertext.
 * Exit codes: 0 = clean/complete, 1 = legacy data remains or a row failed.
 * Take a database snapshot before the real run (see docs/audit/SECOND_PASS_AUDIT.md).
 */
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/app/database/database.service';
import { PiiVault } from '../src/app/security/pii-vault';
import { SessionsRepository } from '../src/app/sessions/sessions.repository';
import { TenantService } from '../src/app/projects/tenant.service';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const verifyOnly = args.includes('--verify');
const batchSizeArg = args.indexOf('--batch-size');
const batchSize =
  batchSizeArg >= 0 ? Number(args[batchSizeArg + 1]) : undefined;
if (
  batchSizeArg >= 0 &&
  (!Number.isFinite(batchSize) || (batchSize ?? 0) < 1)
) {
  console.error('--batch-size requires a positive integer');
  process.exit(2);
}

const config = new ConfigService(process.env);
const database = new DatabaseService(config);
database.onModuleInit();
const repository = new SessionsRepository(
  database,
  config,
  PiiVault.fromConfig(config),
  new TenantService(),
);

try {
  if (verifyOnly) {
    const report = repository.verifyLegacy();
    console.log(JSON.stringify({ mode: 'verify', ...report }, null, 2));
    process.exitCode =
      report.plaintextRows || report.unknownKeyRows || report.originalTextRows
        ? 1
        : 0;
  } else {
    const report = repository.migrateLegacy({ dryRun, batchSize });
    console.log(
      JSON.stringify(
        { mode: dryRun ? 'dry-run' : 'migrate', ...report },
        null,
        2,
      ),
    );
    process.exitCode =
      !dryRun &&
      (report.plaintextRows || report.unknownKeyRows || report.failedRows)
        ? 1
        : 0;
  }
} finally {
  database.onModuleDestroy();
}
