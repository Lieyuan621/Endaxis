import { isMain } from './cli.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { OPERATOR_DEFINITION_OUTPUTS } from './operatorDefinitionOutputs.ts';
import { runCandidateAudit, type SkillAuditOptions } from './candidateAudit.ts';

const DEFAULT_MAX_OPERATOR_SOURCE_BYTES = 1024 * 1024;

export async function auditCandidateOperatorSkills(args: SkillAuditOptions) {
  const candidateRoot = path.resolve(args.candidateRoot);
  const operatorFiles = OPERATOR_DEFINITION_OUTPUTS.map(file => path.join(candidateRoot, file));
  const maxOperatorSourceBytes = args.maxOperatorSourceBytes ?? DEFAULT_MAX_OPERATOR_SOURCE_BYTES;
  const operatorSourceSizes = await Promise.all(
    operatorFiles.map(async file => ({
      file: path.relative(candidateRoot, file).split(path.sep).join('/'),
      bytes: (await fs.stat(file)).size,
    })),
  );
  const oversizedOperatorSources = operatorSourceSizes.filter(
    entry => entry.bytes > maxOperatorSourceBytes,
  );
  if (oversizedOperatorSources.length > 0) {
    throw new Error(
      `candidate operator source size exceeds ${maxOperatorSourceBytes} bytes:\n${oversizedOperatorSources
        .sort((left, right) => right.bytes - left.bytes)
        .map(entry => `${entry.file}: ${entry.bytes}`)
        .join('\n')}`,
    );
  }

  const summary = await runCandidateAudit('operatorSkills', args);
  return {
    ...summary,
    operatorSourceBytes: operatorSourceSizes.reduce((sum, entry) => sum + entry.bytes, 0),
    largestOperatorSource: operatorSourceSizes.toSorted(
      (left, right) => right.bytes - left.bytes,
    )[0],
    maxOperatorSourceBytes,
  };
}

function parseArguments(argv: readonly string[]): SkillAuditOptions {
  let candidateRoot = '';
  let potential = 0;
  let endFrame = 3600;
  let maxOperatorSourceBytes = DEFAULT_MAX_OPERATOR_SOURCE_BYTES;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    const value = argv[index + 1];
    if (argument === '--candidate-root' && value !== undefined) {
      candidateRoot = value;
      index += 1;
    } else if (argument === '--potential' && value !== undefined) {
      potential = Number(value);
      index += 1;
    } else if (argument === '--end-frame' && value !== undefined) {
      endFrame = Number(value);
      index += 1;
    } else if (argument === '--max-operator-source-bytes' && value !== undefined) {
      maxOperatorSourceBytes = Number(value);
      index += 1;
    } else {
      throw new Error(`unknown or incomplete argument: ${argument}`);
    }
  }
  if (candidateRoot.length === 0) throw new Error('--candidate-root is required');
  if (!Number.isInteger(potential) || potential < 0 || potential > 5)
    throw new Error('--potential must be an integer from 0 to 5');
  if (!Number.isInteger(endFrame) || endFrame < 1)
    throw new Error('--end-frame must be a positive integer');
  if (!Number.isInteger(maxOperatorSourceBytes) || maxOperatorSourceBytes < 1) {
    throw new Error('--max-operator-source-bytes must be a positive integer');
  }
  return { candidateRoot, potential, endFrame, maxOperatorSourceBytes };
}

if (isMain(import.meta.url)) {
  const result = await auditCandidateOperatorSkills(parseArguments(process.argv.slice(2)));
  console.log(JSON.stringify(result, null, 2));
}
