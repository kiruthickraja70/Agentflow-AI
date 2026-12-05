const crypto = require('crypto');
const Execution = require('../models/Execution');
const ExecutionLog = require('../models/ExecutionLog');
const Problem = require('../models/Problem');
const approvalTokenStore = require('./approvalTokenStore');

const APPROVAL_TTL_MS = 15 * 60 * 1000; // 15 minutes

function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

function computeParamHash(toolInput) {
  const canonical = canonicalize(toolInput || {});
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken), 'utf8').digest('hex');
}

function timingSafeHexEqual(hexA, hexB) {
  if (typeof hexA !== 'string' || typeof hexB !== 'string' || hexA.length !== hexB.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(hexA, 'utf8'), Buffer.from(hexB, 'utf8'));
}

function deriveRiskAndResource(toolName, toolInput = {}) {
  const highRiskTools = new Set(['send_email_message', 'append_spreadsheet_row', 'restart_local_service']);
  const riskLevel = highRiskTools.has(toolName) ? 'high' : 'medium';
  let affectedResource = toolName || 'external_resource';
  if (toolName === 'send_email_message' && toolInput?.recipient) {
    affectedResource = `Email recipient: ${toolInput.recipient}`;
  } else if (toolName === 'append_spreadsheet_row' && toolInput?.sheet_id) {
    affectedResource = `Spreadsheet: ${toolInput.sheet_id}`;
  } else if (toolName === 'restart_local_service' && toolInput?.service_name) {
    affectedResource = `Local service: ${toolInput.service_name}`;
  }
  return { riskLevel, affectedResource };
}

class ApprovalService {
  async _logApprovalEvent({ executionId, userId, stepNumber, agentName = 'Approval Gate', eventType, message, metadata = {} }) {
    return await ExecutionLog.create({
      executionId,
      userId,
      stepNumber,
      agentName,
      eventType,
      message,
      metadata,
    });
  }

  _emitToExecution(io, executionId, eventName, payload) {
    if (io) {
      io.to(`execution_${executionId}`).emit(eventName, {
        executionId: executionId.toString(),
        timestamp: new Date().toISOString(),
        ...payload,
      });
    }
  }

  _emitToOwner(io, userId, eventName, payload) {
    if (io) {
      io.to(`user_${userId}`).emit(eventName, {
        timestamp: new Date().toISOString(),
        ...payload,
      });
    }
  }

  async createApprovalChallenge({ execution, step, toolName, toolInput, io = null }) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const paramHash = computeParamHash(toolInput);
    const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);

    execution.status = 'waiting_approval';
    execution.pendingApproval = {
      required: true,
      status: 'pending',
      userId: execution.userId,
      stepNumber: step.stepNumber,
      action: step.action,
      toolName,
      toolInput,
      approvalReason: step.approvalReason || 'Operator approval required before executing sensitive action.',
      tokenHash,
      paramHash,
      isConsumed: false,
      expiresAt,
      requestedAt: new Date(),
    };

    await execution.save();

    // Store encrypted raw token in Redis (with strict TTL) for single owner retrieval across restarts
    await approvalTokenStore.setToken(execution._id.toString(), {
      rawToken,
      userId: execution.userId.toString(),
      ttlMs: APPROVAL_TTL_MS,
    });

    await this._logApprovalEvent({
      executionId: execution._id,
      userId: execution.userId,
      stepNumber: step.stepNumber,
      eventType: 'APPROVAL_REQUIRED',
      message: `Approval challenge created for step ${step.stepNumber} (${toolName}).`,
      metadata: {
        stepNumber: step.stepNumber,
        toolName,
        paramHash,
        expiresAt,
      },
    });

    // Notify execution room without secrets
    this._emitToExecution(io, execution._id, 'approval_required', {
      stepNumber: step.stepNumber,
      action: step.action,
      toolName,
      approvalReason: execution.pendingApproval.approvalReason,
      expiresAt,
    });

    // Notify authenticated owner room
    this._emitToOwner(io, execution.userId, 'approval_required', {
      executionId: execution._id.toString(),
      stepNumber: step.stepNumber,
      action: step.action,
      toolName,
      expiresAt,
    });

    return {
      stepNumber: step.stepNumber,
      toolName,
      paramHash,
      expiresAt,
    };
  }

  async _expireChallengeIfNeeded(exec, io = null) {
    if (
      exec.pendingApproval &&
      exec.pendingApproval.status === 'pending' &&
      exec.pendingApproval.expiresAt &&
      exec.pendingApproval.expiresAt <= new Date()
    ) {
      const expiredUpdate = await Execution.findOneAndUpdate(
        {
          _id: exec._id,
          status: 'waiting_approval',
          'pendingApproval.status': 'pending',
        },
        {
          $set: {
            status: 'failed',
            completedAt: new Date(),
            'pendingApproval.status': 'expired',
            'pendingApproval.isConsumed': true,
          },
        },
        { new: true }
      );

      await approvalTokenStore.deleteToken(exec._id.toString());

      if (expiredUpdate) {
        await Problem.updateOne({ _id: exec.problemId }, { $set: { status: 'failed' } });
        await this._logApprovalEvent({
          executionId: exec._id,
          userId: exec.userId,
          stepNumber: exec.pendingApproval.stepNumber,
          eventType: 'APPROVAL_EXPIRED',
          message: `Approval challenge for step ${exec.pendingApproval.stepNumber} expired.`,
        });
        this._emitToExecution(io, exec._id, 'approval_expired', {
          stepNumber: exec.pendingApproval.stepNumber,
        });
      }
      return true;
    }
    return false;
  }

  async getPendingApproval(executionId, userId, io = null) {
    const exec = await Execution.findOne({ _id: executionId, userId });
    if (!exec) {
      const err = new Error('Execution not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    if (!exec.pendingApproval || !exec.pendingApproval.required) {
      const err = new Error('No pending approval challenge for this execution');
      err.statusCode = 400;
      throw err;
    }

    const wasExpired = await this._expireChallengeIfNeeded(exec, io);
    if (wasExpired || exec.pendingApproval.status === 'expired') {
      const err = new Error('Approval challenge has expired');
      err.statusCode = 410;
      throw err;
    }

    // Pop encrypted one-time raw token at most once for the authenticated owner
    let oneTimeToken = null;
    if (exec.pendingApproval.status === 'pending' && !exec.pendingApproval.isConsumed) {
      oneTimeToken = await approvalTokenStore.popToken(exec._id.toString(), userId.toString());
    }

    const { riskLevel, affectedResource } = deriveRiskAndResource(
      exec.pendingApproval.toolName,
      exec.pendingApproval.toolInput
    );

    return {
      executionId: exec._id,
      status: exec.pendingApproval.status,
      stepNumber: exec.pendingApproval.stepNumber,
      requestingAgent: exec.currentAgent || 'Execution Agent',
      action: exec.pendingApproval.action,
      toolName: exec.pendingApproval.toolName,
      toolInput: exec.pendingApproval.toolInput,
      riskLevel,
      affectedResource,
      paramHash: exec.pendingApproval.paramHash,
      approvalReason: exec.pendingApproval.approvalReason,
      expiresAt: exec.pendingApproval.expiresAt,
      requestedAt: exec.pendingApproval.requestedAt,
      isConsumed: exec.pendingApproval.isConsumed,
      ...(oneTimeToken ? { approvalToken: oneTimeToken } : {}),
    };
  }

  async approveStep(executionId, userId, { approvalToken, stepNumber, toolName, toolInput }, io = null) {
    const exec = await Execution.findOne({ _id: executionId, userId });
    if (!exec) {
      const err = new Error('Execution not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    if (!exec.pendingApproval || !exec.pendingApproval.required) {
      const err = new Error('No pending approval challenge for this execution');
      err.statusCode = 400;
      throw err;
    }

    const wasExpired = await this._expireChallengeIfNeeded(exec, io);
    if (wasExpired || exec.pendingApproval.status === 'expired') {
      const err = new Error('Approval challenge has expired');
      err.statusCode = 410;
      throw err;
    }

    if (exec.pendingApproval.status !== 'pending' || exec.pendingApproval.isConsumed || exec.status !== 'waiting_approval') {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber: exec.pendingApproval.stepNumber,
        eventType: 'APPROVAL_DUPLICATE_ATTEMPT',
        message: `Duplicate or conflicting approval attempt when status is '${exec.pendingApproval.status}'.`,
      });
      const err = new Error('Approval challenge has already been processed');
      err.statusCode = 409;
      throw err;
    }

    if (!approvalToken || typeof approvalToken !== 'string' || !approvalToken.trim()) {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber: exec.pendingApproval.stepNumber,
        eventType: 'APPROVAL_INVALID_ATTEMPT',
        message: 'Invalid approval attempt: missing or empty approval token.',
      });
      const err = new Error('Approval token is required');
      err.statusCode = 403;
      throw err;
    }

    const submittedTokenHash = hashToken(approvalToken);
    const submittedParamHash = computeParamHash(toolInput);

    const tokenMatches = timingSafeHexEqual(submittedTokenHash, exec.pendingApproval.tokenHash);
    const stepMatches = Number(stepNumber) === exec.pendingApproval.stepNumber;
    const toolMatches = toolName === exec.pendingApproval.toolName;
    const paramsMatch = timingSafeHexEqual(submittedParamHash, exec.pendingApproval.paramHash);

    if (!tokenMatches || !stepMatches || !toolMatches || !paramsMatch) {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber: exec.pendingApproval.stepNumber,
        eventType: 'APPROVAL_INVALID_ATTEMPT',
        message: 'Invalid approval attempt: token or bound step/tool/parameters mismatch.',
        metadata: {
          stepMatches,
          toolMatches,
          paramsMatch,
          tokenMatches,
        },
      });
      const err = new Error('Invalid approval token or bound step/tool/parameters mismatch');
      err.statusCode = 403;
      throw err;
    }

    // Atomic single-use consumption preventing concurrent approval race conditions
    const updated = await Execution.findOneAndUpdate(
      {
        _id: executionId,
        userId,
        status: 'waiting_approval',
        'pendingApproval.required': true,
        'pendingApproval.status': 'pending',
        'pendingApproval.isConsumed': false,
        'pendingApproval.stepNumber': stepNumber,
        'pendingApproval.toolName': toolName,
        'pendingApproval.paramHash': submittedParamHash,
        'pendingApproval.tokenHash': submittedTokenHash,
        'pendingApproval.expiresAt': { $gt: new Date() },
      },
      {
        $set: {
          status: 'running',
          'pendingApproval.isConsumed': true,
          'pendingApproval.status': 'approved',
          'pendingApproval.consumedAt': new Date(),
        },
        $addToSet: {
          approvedStepNumbers: stepNumber,
        },
      },
      { new: true }
    );

    if (!updated) {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber,
        eventType: 'APPROVAL_DUPLICATE_ATTEMPT',
        message: 'Concurrent or duplicate approval consumption rejected atomically.',
      });
      const err = new Error('Approval challenge already consumed or expired');
      err.statusCode = 409;
      throw err;
    }

    await approvalTokenStore.deleteToken(exec._id.toString());

    await this._logApprovalEvent({
      executionId: exec._id,
      userId,
      stepNumber,
      eventType: 'APPROVAL_GRANTED',
      message: `Operator granted approval for step ${stepNumber} (${toolName}).`,
      metadata: {
        stepNumber,
        toolName,
        paramHash: submittedParamHash,
      },
    });

    this._emitToExecution(io, exec._id, 'approval_granted', {
      stepNumber,
      toolName,
      approvedBy: userId.toString(),
    });

    return updated;
  }

  async rejectStep(executionId, userId, { stepNumber, reason = 'Rejected by operator' }, io = null) {
    const exec = await Execution.findOne({ _id: executionId, userId });
    if (!exec) {
      const err = new Error('Execution not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    if (!exec.pendingApproval || !exec.pendingApproval.required) {
      const err = new Error('No pending approval challenge for this execution');
      err.statusCode = 400;
      throw err;
    }

    const wasExpired = await this._expireChallengeIfNeeded(exec, io);
    if (wasExpired || exec.pendingApproval.status === 'expired') {
      const err = new Error('Approval challenge has expired');
      err.statusCode = 410;
      throw err;
    }

    if (exec.pendingApproval.status !== 'pending' || exec.pendingApproval.isConsumed || exec.status !== 'waiting_approval') {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber: exec.pendingApproval.stepNumber,
        eventType: 'APPROVAL_DUPLICATE_ATTEMPT',
        message: `Rejection attempted on already-processed approval ('${exec.pendingApproval.status}').`,
      });
      const err = new Error('Approval challenge has already been processed');
      err.statusCode = 409;
      throw err;
    }

    if (stepNumber !== undefined && Number(stepNumber) !== exec.pendingApproval.stepNumber) {
      await this._logApprovalEvent({
        executionId: exec._id,
        userId,
        stepNumber: exec.pendingApproval.stepNumber,
        eventType: 'APPROVAL_INVALID_ATTEMPT',
        message: 'Rejection step number mismatch.',
      });
      const err = new Error('Step number does not match pending approval');
      err.statusCode = 403;
      throw err;
    }

    const targetStep = exec.pendingApproval.stepNumber;
    const updated = await Execution.findOneAndUpdate(
      {
        _id: executionId,
        userId,
        status: 'waiting_approval',
        'pendingApproval.status': 'pending',
        'pendingApproval.isConsumed': false,
      },
      {
        $set: {
          status: 'failed',
          completedAt: new Date(),
          'pendingApproval.isConsumed': true,
          'pendingApproval.status': 'rejected',
          'pendingApproval.rejectedAt': new Date(),
          'pendingApproval.rejectionReason': reason,
        },
      },
      { new: true }
    );

    if (!updated) {
      const err = new Error('Approval challenge already processed');
      err.statusCode = 409;
      throw err;
    }

    await approvalTokenStore.deleteToken(exec._id.toString());

    // Update waiting step result to failed due to operator rejection
    const existingIdx = updated.stepResults.findIndex((r) => r.stepNumber === targetStep);
    const failedStepRecord = {
      stepNumber: targetStep,
      agent: exec.currentAgent || 'Execution Agent',
      action: exec.pendingApproval.action,
      toolName: exec.pendingApproval.toolName,
      toolInput: exec.pendingApproval.toolInput,
      status: 'failed',
      validationStatus: 'FAILED',
      validationDefects: [`Operator rejected approval: ${reason}`],
      errorCategory: 'APPROVAL_REJECTED',
      errorMessage: reason,
      completedAt: new Date(),
    };
    if (existingIdx !== -1) {
      updated.stepResults[existingIdx] = failedStepRecord;
    } else {
      updated.stepResults.push(failedStepRecord);
    }

    updated.finalReport = {
      summary: `Execution halted at step ${targetStep}: operator rejected sensitive action (${reason}).`,
      resolutionStatus: 'failed',
      completedSteps: updated.stepResults.filter((r) => r.status === 'passed').map((r) => r.stepNumber),
      failedSteps: [targetStep],
      waitingApprovalSteps: [],
      evidence: [],
      recoveryHistory: [],
      generatedAt: new Date(),
    };
    await updated.save();

    await Problem.updateOne({ _id: updated.problemId }, { $set: { status: 'failed' } });

    await this._logApprovalEvent({
      executionId: updated._id,
      userId,
      stepNumber: targetStep,
      eventType: 'APPROVAL_REJECTED',
      message: `Operator rejected step ${targetStep}: ${reason}`,
    });

    this._emitToExecution(io, updated._id, 'approval_rejected', {
      stepNumber: targetStep,
      reason,
    });
    this._emitToExecution(io, updated._id, 'execution_failed', {
      status: 'failed',
      reason: `Approval rejected: ${reason}`,
    });

    return updated;
  }
}

module.exports = {
  approvalService: new ApprovalService(),
  computeParamHash,
  hashToken,
};
