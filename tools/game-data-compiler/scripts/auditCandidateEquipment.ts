import { isMain } from './cli.ts';
import { runCandidateAudit, type AuditOptions } from './candidateAudit.ts';

/** 在候选覆盖视图中逐项真实装配武器、单件装备和套装。 */
export function auditCandidateEquipment(args: AuditOptions) {
  return runCandidateAudit('equipment', args);
}

function parseArguments(argv: readonly string[]): AuditOptions {
  let candidateRoot = '';
  let endFrame = 300;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    const value = argv[index + 1];
    if (argument === '--candidate-root' && value !== undefined) {
      candidateRoot = value;
      index += 1;
    } else if (argument === '--end-frame' && value !== undefined) {
      endFrame = Number(value);
      index += 1;
    } else {
      throw new Error(`unknown or incomplete argument: ${argument}`);
    }
  }
  if (candidateRoot.length === 0) throw new Error('--candidate-root is required');
  if (!Number.isInteger(endFrame) || endFrame < 1) {
    throw new Error('--end-frame must be a positive integer');
  }
  return { candidateRoot, endFrame };
}

if (isMain(import.meta.url)) {
  const result = await auditCandidateEquipment(parseArguments(process.argv.slice(2)));
  console.log(JSON.stringify(result, null, 2));
}
