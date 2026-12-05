const Execution = require('../models/Execution');
const ExecutionLog = require('../models/ExecutionLog');
const { computeParamHash } = require('./approvalService');

function isLiveExternalWritesEnabled() {
  return String(process.env.ENABLE_LIVE_EXTERNAL_WRITES || 'false').toLowerCase() === 'true';
}

/**
 * Controlled Express-side external write gate.
 * Live external writes are disabled by default unless ENABLE_LIVE_EXTERNAL_WRITES=true.
 * Enforces owner verification, consumed cryptographic approval, parameter hash match,
 * and idempotency protection before invoking a provider adapter.
 */
async function executeControlledExternalWrite({
  userId,
  executionId,
  stepNumber,
  toolName,
  toolInput,
  idempotencyKey,
  providerExecutor = null,
}) {
  const exec = await Execution.findOne({ _id: executionId, userId });
  if (!exec) {
    const err = new Error('Execution not found or unauthorized access');
    err.statusCode = 404;
    throw err;
  }

  const pa = exec.pendingApproval;
  if (
    !pa ||
    pa.status !== 'approved' ||
    pa.isConsumed !== true ||
    pa.stepNumber !== Number(stepNumber) ||
    pa.toolName !== toolName
  ) {
    const err = new Error('Explicit consumed approval for this step and tool is required');
    err.statusCode = 403;
    throw err;
  }

  const submittedHash = computeParamHash(toolInput || {});
  if (submittedHash !== pa.paramHash) {
    const err = new Error('Tool parameters do not match approved parameter hash');
    err.statusCode = 403;
    throw err;
  }

  const existingInv = (exec.toolInvocations || []).find((i) => i.idempotencyKey === idempotencyKey);
  if (existingInv && existingInv.state === 'succeeded' && existingInv.cachedOutput) {
    return existingInv.cachedOutput;
  }
  if (existingInv && existingInv.state === 'outcome_unknown') {
    const err = new Error('Uncertain prior write outcome; refusing duplicate external write');
    err.statusCode = 409;
    throw err;
  }

  if (!isLiveExternalWritesEnabled() || typeof providerExecutor !== 'function') {
    await ExecutionLog.create({
      executionId: exec._id,
      userId,
      stepNumber,
      agentName: 'Controlled Write Gate',
      eventType: 'STEP_COMPLETED',
      message: `Live external writes disabled by default; '${toolName}' completed in safe dry-run mode.`,
      metadata: { toolName, paramHash: submittedHash, dryRun: true },
    });
    return {
      status: 'live_writes_disabled',
      dry_run: true,
      tool_name: toolName,
      param_hash: submittedHash,
    };
  }

  const result = await providerExecutor({ userId, toolName, toolInput });
  await ExecutionLog.create({
    executionId: exec._id,
    userId,
    stepNumber,
    agentName: 'Controlled Write Gate',
    eventType: 'STEP_COMPLETED',
    message: `Controlled external write executed for '${toolName}'.`,
    metadata: { toolName, paramHash: submittedHash, dryRun: false },
  });
  return {
    status: 'executed',
    dry_run: false,
    tool_name: toolName,
    result,
  };
}

module.exports = {
  isLiveExternalWritesEnabled,
  executeControlledExternalWrite,
};
