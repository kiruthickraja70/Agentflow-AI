const crypto = require('crypto');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const Execution = require('../models/Execution');
const ExecutionLog = require('../models/ExecutionLog');
const aiGateway = require('./aiGatewayService');
const { approvalService } = require('./approvalService');
const integrationService = require('./integrationService');
const executionQueue = require('./executionQueue');

const STATE_MUTATING_TOOLS = new Set([
  'send_email_message',
  'append_spreadsheet_row',
  'restart_local_service',
]);

class ExecutionService {
  computeStepIdempotencyKey(executionId, stepNumber, action, toolParams = {}) {
    const canonical = JSON.stringify(toolParams || {}, Object.keys(toolParams || {}).sort());
    const paramHash = crypto.createHash('sha256').update(canonical).digest('hex');
    return crypto
      .createHash('sha256')
      .update(`${executionId}:${stepNumber}:${action}:${paramHash}`)
      .digest('hex');
  }

  async _logEvent({ executionId, userId, stepNumber = null, agentName, eventType, message, metadata = {} }) {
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

  _emitEvent(io, executionId, eventName, payload) {
    if (io) {
      io.to(`execution_${executionId}`).emit(eventName, {
        executionId: executionId.toString(),
        timestamp: new Date().toISOString(),
        ...payload,
      });
    }
  }

  async startExecution(problemId, userId, io = null, { runSynchronously = false } = {}) {
    const problem = await Problem.findOne({ _id: problemId, userId });
    if (!problem) {
      const err = new Error('Problem not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    if (!problem.executionPlanId) {
      const err = new Error('No execution plan exists for this problem');
      err.statusCode = 400;
      throw err;
    }

    const plan = await ExecutionPlan.findOne({ _id: problem.executionPlanId, userId });
    if (!plan) {
      const err = new Error('Execution plan not found');
      err.statusCode = 404;
      throw err;
    }

    if (!plan.isApproved || plan.status !== 'approved') {
      const err = new Error('Execution plan must be approved before starting execution');
      err.statusCode = 400;
      throw err;
    }

    // Prevent duplicate active execution for the same problem
    const existingActive = await Execution.findOne({
      problemId: problem._id,
      status: { $in: ['pending', 'running', 'waiting_approval', 'paused'] },
    });
    if (existingActive) {
      const err = new Error('An active execution already exists for this problem');
      err.statusCode = 409;
      throw err;
    }

    const execution = await Execution.create({
      problemId: problem._id,
      userId,
      planId: plan._id,
      status: 'running',
      currentAgent: 'Dispatch Agent',
      currentStepIndex: 0,
      totalSteps: plan.steps.length,
      startedAt: new Date(),
    });

    problem.status = 'executing';
    await problem.save();

    await this._logEvent({
      executionId: execution._id,
      userId,
      agentName: 'Dispatch Agent',
      eventType: 'EXECUTION_STARTED',
      message: `Execution started for problem "${problem.title}" (${plan.steps.length} steps).`,
    });

    this._emitEvent(io, execution._id, 'execution_started', {
      problemId: problem._id.toString(),
      totalSteps: plan.steps.length,
    });

    if (runSynchronously) {
      await this.runExecutionLoop(execution._id, io);
      return await Execution.findById(execution._id);
    }

    if (executionQueue.isDistributedQueueActive()) {
      await executionQueue.enqueueExecutionJob(execution._id, 'start');
    } else {
      setImmediate(() => {
        this.runExecutionLoop(execution._id, io).catch((err) => {
          console.error(`[ExecutionService] Background loop error for ${execution._id}:`, err.message);
        });
      });
    }

    return execution;
  }

  async runExecutionLoop(executionId, io = null) {
    // Acquire distributed Redis lease (when configured) + atomic MongoDB lock
    const lockOwner = `worker_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const hasLease = await executionQueue.acquireExecutionLease(executionId.toString(), lockOwner);
    if (!hasLease) {
      return null;
    }

    const lockExpiryCutoff = new Date(Date.now() - 2 * 60 * 1000);
    const lockedExec = await Execution.findOneAndUpdate(
      {
        _id: executionId,
        status: 'running',
        $or: [
          { 'activeLock.locked': { $ne: true } },
          { 'activeLock.lockedAt': { $lte: lockExpiryCutoff } },
        ],
      },
      {
        $set: {
          'activeLock.locked': true,
          'activeLock.lockedAt': new Date(),
          'activeLock.lockOwner': lockOwner,
        },
      },
      { new: true }
    );

    if (!lockedExec) {
      await executionQueue.releaseExecutionLease(executionId.toString(), lockOwner);
      return null;
    }

    try {
      const execution = await Execution.findById(executionId);
      const plan = await ExecutionPlan.findById(execution.planId);
      const problem = await Problem.findById(execution.problemId);

      const completedSet = new Set(
        execution.stepResults.filter((r) => r.status === 'passed').map((r) => r.stepNumber)
      );
      const failedSet = new Set(
        execution.stepResults.filter((r) => r.status === 'failed').map((r) => r.stepNumber)
      );
      const priorOutputs = {};
      for (const r of execution.stepResults) {
        if (r.status === 'passed' && r.toolOutput) {
          priorOutputs[r.stepNumber] = r.toolOutput;
        }
      }

      for (const step of plan.steps) {
        // Reload fresh status before each step to respect pause/cancel requests
        const fresh = await Execution.findById(executionId).select('status');
        if (!fresh || ['paused', 'cancelled', 'waiting_approval', 'failed', 'completed'].includes(fresh.status)) {
          break;
        }

        if (completedSet.has(step.stepNumber) || failedSet.has(step.stepNumber)) {
          continue;
        }

        // Check dependencies
        const deps = step.dependsOn || [];
        if (deps.some((d) => failedSet.has(d))) {
          failedSet.add(step.stepNumber);
          execution.stepResults.push({
            stepNumber: step.stepNumber,
            agent: step.agent,
            action: step.action,
            status: 'failed',
            validationStatus: 'FAILED',
            validationDefects: [`Blocked due to failed prerequisite step(s): ${deps.join(', ')}`],
            errorCategory: 'DEPENDENCY_FAILED',
            errorMessage: 'Prerequisite step failed.',
            startedAt: new Date(),
            completedAt: new Date(),
            durationMs: 0,
          });
          await execution.save();
          continue;
        }

        const stepStart = new Date();
        const idempotencyKey = this.computeStepIdempotencyKey(
          execution._id.toString(),
          step.stepNumber,
          step.action,
          step.toolParams || {}
        );

        // Check existing tool invocation state for durability & idempotency
        const existingInv = execution.toolInvocations.find(
          (inv) => inv.idempotencyKey === idempotencyKey
        );

        if (existingInv && existingInv.state === 'outcome_unknown' && existingInv.isStateMutating) {
          // Never blindly repeat an uncertain state-mutating action
          failedSet.add(step.stepNumber);
          execution.status = 'failed';
          execution.stepResults.push({
            stepNumber: step.stepNumber,
            agent: step.agent,
            action: step.action,
            toolName: existingInv.toolName,
            status: 'failed',
            validationStatus: 'FAILED',
            validationDefects: ['Uncertain outcome after crash for state-mutating action; manual reconciliation required.'],
            idempotencyKey,
            errorCategory: 'OUTCOME_UNKNOWN',
            errorMessage: 'Uncertain state-mutating tool outcome after crash.',
            startedAt: stepStart,
            completedAt: new Date(),
            durationMs: 0,
          });
          await execution.save();
          await this._logEvent({
            executionId: execution._id,
            userId: execution.userId,
            stepNumber: step.stepNumber,
            agentName: step.agent,
            eventType: 'STEP_FAILED',
            message: `Step ${step.stepNumber} halted: uncertain outcome after crash for state-mutating tool.`,
          });
          this._emitEvent(io, execution._id, 'step_failed', {
            stepNumber: step.stepNumber,
            reason: 'OUTCOME_UNKNOWN',
          });
          break;
        }

        let stepRes;
        if (existingInv && existingInv.state === 'succeeded' && existingInv.cachedOutput) {
          stepRes = existingInv.cachedOutput;
        } else {
          // Persist invocation intent BEFORE dispatch
          const isMutating = Boolean(step.requiresApproval) || STATE_MUTATING_TOOLS.has(step.toolName);
          if (!existingInv) {
            execution.toolInvocations.push({
              idempotencyKey,
              stepNumber: step.stepNumber,
              toolName: step.toolName || step.action,
              isStateMutating: isMutating,
              state: 'invoking',
              updatedAt: new Date(),
            });
          } else {
            existingInv.state = 'invoking';
            existingInv.updatedAt = new Date();
          }
          execution.currentAgent = step.agent;
          await execution.save();

          await this._logEvent({
            executionId: execution._id,
            userId: execution.userId,
            stepNumber: step.stepNumber,
            agentName: step.agent,
            eventType: 'STEP_STARTED',
            message: `Executing step ${step.stepNumber}: ${step.action}`,
          });

          this._emitEvent(io, execution._id, 'step_started', {
            stepNumber: step.stepNumber,
            agent: step.agent,
            action: step.action,
          });

          try {
            const isStepApproved =
              (execution.approvedStepNumbers || []).includes(step.stepNumber) &&
              execution.pendingApproval &&
              execution.pendingApproval.stepNumber === step.stepNumber &&
              execution.pendingApproval.status === 'approved' &&
              execution.pendingApproval.isConsumed === true;

            stepRes = await aiGateway.executeStep({
              execution_id: execution._id.toString(),
              problem_id: problem._id.toString(),
              step: {
                step_number: step.stepNumber,
                agent: step.agent,
                action: step.action,
                description: step.description,
                depends_on: step.dependsOn || [],
                requires_approval: step.requiresApproval || false,
                approval_reason: step.approvalReason || null,
                approved: isStepApproved,
                ...(isStepApproved
                  ? {
                      tool_name: execution.pendingApproval.toolName,
                      tool_params: execution.pendingApproval.toolInput,
                    }
                  : step.toolName
                  ? {
                      tool_name: step.toolName,
                      tool_params: step.toolParams || {},
                    }
                  : {}),
              },
              context: {
                title: problem.title,
                description: problem.description,
                category: problem.category,
              },
              prior_outputs: priorOutputs,
            });

            // Fulfill read-only Gmail listing securely in Express without exposing OAuth tokens to FastAPI/LLMs
            if (
              stepRes.tool_name === 'list_gmail_messages' &&
              (stepRes.status === 'passed' || stepRes.status === 'completed')
            ) {
              try {
                const maxResults = Number(stepRes.tool_input?.max_results) || 5;
                const query = stepRes.tool_input?.query || '';
                const messages = await integrationService.listGmailMessages(execution.userId, {
                  q: query,
                  maxResults,
                });
                stepRes.tool_output = {
                  status: 'completed',
                  read_only: true,
                  count: messages.length,
                  messages: messages.map((m) => ({
                    id: m.id,
                    from: m.from,
                    subject: m.subject,
                    date: m.date,
                    snippet: m.snippet,
                    classification: m.classification,
                  })),
                };
              } catch (gmailErr) {
                stepRes.status = 'failed';
                stepRes.validation_status = 'FAILED';
                stepRes.validation_defects = [gmailErr.message];
                stepRes.error_category = 'INTEGRATION_ERROR';
                stepRes.error_message = gmailErr.message;
                stepRes.tool_output = null;
              }
            }

            // Fulfill read-only Google Drive listing securely in Express without invoking Qdrant/RAG/LLMs
            if (
              stepRes.tool_name === 'list_google_drive_files' &&
              (stepRes.status === 'passed' || stepRes.status === 'completed')
            ) {
              try {
                const maxResults = Number(stepRes.tool_input?.max_results) || 5;
                const query = stepRes.tool_input?.query || '';
                const files = await integrationService.listDriveFiles(execution.userId, {
                  q: query,
                  pageSize: maxResults,
                });
                stepRes.tool_output = {
                  status: 'completed',
                  read_only: true,
                  count: files.length,
                  files,
                };
              } catch (driveErr) {
                stepRes.status = 'failed';
                stepRes.validation_status = 'FAILED';
                stepRes.validation_defects = [driveErr.message];
                stepRes.error_category = 'INTEGRATION_ERROR';
                stepRes.error_message = driveErr.message;
                stepRes.tool_output = null;
              }
            }

            // Fulfill read-only Google Sheets listing securely in Express
            if (
              stepRes.tool_name === 'list_google_sheets' &&
              (stepRes.status === 'passed' || stepRes.status === 'completed')
            ) {
              try {
                const maxResults = Number(stepRes.tool_input?.max_results) || 5;
                const query = stepRes.tool_input?.query || '';
                const spreadsheets = await integrationService.listSpreadsheets(execution.userId, {
                  q: query,
                  pageSize: maxResults,
                });
                stepRes.tool_output = {
                  status: 'completed',
                  read_only: true,
                  count: spreadsheets.length,
                  spreadsheets,
                };
              } catch (sheetsErr) {
                stepRes.status = 'failed';
                stepRes.validation_status = 'FAILED';
                stepRes.validation_defects = [sheetsErr.message];
                stepRes.error_category = 'INTEGRATION_ERROR';
                stepRes.error_message = sheetsErr.message;
                stepRes.tool_output = null;
              }
            }

            // Fulfill read-only Google Calendar upcoming events listing securely in Express
            if (
              stepRes.tool_name === 'list_google_calendar_events' &&
              (stepRes.status === 'passed' || stepRes.status === 'completed')
            ) {
              try {
                const maxResults = Number(stepRes.tool_input?.max_results) || 5;
                const query = stepRes.tool_input?.query || '';
                const events = await integrationService.listCalendarEvents(execution.userId, {
                  q: query,
                  maxResults,
                });
                stepRes.tool_output = {
                  status: 'completed',
                  read_only: true,
                  count: events.length,
                  events,
                };
              } catch (calErr) {
                stepRes.status = 'failed';
                stepRes.validation_status = 'FAILED';
                stepRes.validation_defects = [calErr.message];
                stepRes.error_category = 'INTEGRATION_ERROR';
                stepRes.error_message = calErr.message;
                stepRes.tool_output = null;
              }
            }
          } catch (gatewayErr) {
            const invRef = execution.toolInvocations.find(
              (inv) => inv.idempotencyKey === idempotencyKey
            );
            if (invRef) {
              invRef.state = STATE_MUTATING_TOOLS.has(invRef.toolName) || invRef.isStateMutating
                ? 'outcome_unknown'
                : 'failed';
              invRef.updatedAt = new Date();
            }

            failedSet.add(step.stepNumber);
            execution.status = 'failed';
            execution.stepResults.push({
              stepNumber: step.stepNumber,
              agent: step.agent,
              action: step.action,
              status: 'failed',
              validationStatus: 'FAILED',
              validationDefects: [gatewayErr.message],
              idempotencyKey,
              errorCategory: 'API_FAILURE',
              errorMessage: gatewayErr.message,
              startedAt: stepStart,
              completedAt: new Date(),
              durationMs: Date.now() - stepStart.getTime(),
            });
            await execution.save();

            await this._logEvent({
              executionId: execution._id,
              userId: execution.userId,
              stepNumber: step.stepNumber,
              agentName: step.agent,
              eventType: 'STEP_FAILED',
              message: `Step ${step.stepNumber} failed: ${gatewayErr.message}`,
            });

            this._emitEvent(io, execution._id, 'step_failed', {
              stepNumber: step.stepNumber,
              error: gatewayErr.message,
            });
            break;
          }

          // Update toolInvocation durability record
          const invRef = execution.toolInvocations.find(
            (inv) => inv.idempotencyKey === idempotencyKey
          );
          if (invRef) {
            invRef.toolName = stepRes.tool_name || invRef.toolName;
            invRef.isStateMutating = STATE_MUTATING_TOOLS.has(stepRes.tool_name);
            invRef.state =
              stepRes.status === 'waiting_approval'
                ? 'prepared'
                : stepRes.status === 'passed'
                ? 'succeeded'
                : 'failed';
            if (stepRes.status === 'passed') {
              invRef.cachedOutput = stepRes;
            }
            invRef.updatedAt = new Date();
          }
        }

        const stepEnd = new Date();
        // Remove prior waiting_approval placeholder for this step if resuming after approval
        execution.stepResults = execution.stepResults.filter(
          (r) => !(r.stepNumber === step.stepNumber && r.status === 'waiting_approval')
        );
        execution.stepResults.push({
          stepNumber: step.stepNumber,
          agent: step.agent,
          action: step.action,
          toolName: stepRes.tool_name,
          toolInput: stepRes.tool_input,
          toolOutput: stepRes.tool_output,
          status: stepRes.status,
          validationStatus: stepRes.validation_status,
          validationDefects: stepRes.validation_defects || [],
          retryCount: stepRes.retry_count || 0,
          recoveryHistory: (stepRes.recovery_history || []).map((r) => ({
            attempt: r.attempt,
            errorCategory: r.error_category,
            errorMessage: r.error_message,
            backoffSeconds: r.backoff_seconds,
            actionTaken: r.action_taken,
            timestamp: r.timestamp,
          })),
          idempotencyKey: stepRes.idempotency_key || idempotencyKey,
          dryRun: Boolean(stepRes.dry_run),
          errorCategory: stepRes.error_category,
          errorMessage: stepRes.error_message,
          startedAt: stepStart,
          completedAt: stepEnd,
          durationMs: stepEnd.getTime() - stepStart.getTime(),
        });

        if (!execution.idempotencyKeys.includes(idempotencyKey)) {
          execution.idempotencyKeys.push(idempotencyKey);
        }

        execution.currentStepIndex = execution.stepResults.length;

        if (stepRes.status === 'waiting_approval') {
          await approvalService.createApprovalChallenge({
            execution,
            step,
            toolName: stepRes.tool_name,
            toolInput: stepRes.tool_input,
            io,
          });
          break;
        } else if (stepRes.status === 'passed') {
          completedSet.add(step.stepNumber);
          if (stepRes.tool_output) {
            priorOutputs[step.stepNumber] = stepRes.tool_output;
          }
          await execution.save();
          await this._logEvent({
            executionId: execution._id,
            userId: execution.userId,
            stepNumber: step.stepNumber,
            agentName: step.agent,
            eventType: 'STEP_COMPLETED',
            message: `Step ${step.stepNumber} passed validation.`,
            metadata: { toolName: stepRes.tool_name, dryRun: stepRes.dry_run },
          });
          this._emitEvent(io, execution._id, 'step_completed', {
            stepNumber: step.stepNumber,
            toolName: stepRes.tool_name,
            dryRun: stepRes.dry_run,
          });
        } else {
          failedSet.add(step.stepNumber);
          await execution.save();
          await this._logEvent({
            executionId: execution._id,
            userId: execution.userId,
            stepNumber: step.stepNumber,
            agentName: step.agent,
            eventType: 'STEP_FAILED',
            message: `Step ${step.stepNumber} failed: ${stepRes.error_message || 'Validation failed'}`,
          });
          this._emitEvent(io, execution._id, 'step_failed', {
            stepNumber: step.stepNumber,
            error: stepRes.error_message,
          });
        }
      }

      // Finalize execution if still running (all steps processed)
      const finalExec = await Execution.findById(executionId);
      if (finalExec && finalExec.status === 'running') {
        const finalStatus = failedSet.size > 0 ? 'failed' : 'completed';
        try {
          const report = await aiGateway.generateReport({
            execution_id: finalExec._id.toString(),
            problem_id: problem._id.toString(),
            engine_status: finalStatus.toUpperCase(),
            step_results: finalExec.stepResults.map((r) => ({
              step_number: r.stepNumber,
              agent: r.agent,
              action: r.action,
              tool_name: r.toolName,
              tool_input: r.toolInput,
              tool_output: r.toolOutput,
              status: r.status,
              validation_status: r.validationStatus,
              validation_defects: r.validationDefects || [],
              retry_count: r.retryCount || 0,
              recovery_history: [],
              idempotency_key: r.idempotencyKey,
              dry_run: Boolean(r.dryRun),
              error_category: r.errorCategory,
              error_message: r.errorMessage,
            })),
          });
          finalExec.finalReport = {
            summary: report.summary,
            resolutionStatus: report.resolution_status,
            completedSteps: report.completed_steps,
            failedSteps: report.failed_steps,
            waitingApprovalSteps: report.waiting_approval_steps,
            evidence: report.evidence,
            recoveryHistory: report.recovery_history,
            generatedAt: new Date(),
          };
        } catch (repErr) {
          finalExec.finalReport = {
            summary: `Execution finished with status ${finalStatus}.`,
            resolutionStatus: finalStatus === 'completed' ? 'resolved' : 'failed',
            completedSteps: Array.from(completedSet),
            failedSteps: Array.from(failedSet),
            evidence: [],
            recoveryHistory: [],
            generatedAt: new Date(),
          };
        }

        finalExec.status = finalStatus;
        finalExec.completedAt = new Date();
        await finalExec.save();

        problem.status = finalStatus;
        await problem.save();

        const eventType = finalStatus === 'completed' ? 'EXECUTION_COMPLETED' : 'EXECUTION_FAILED';
        const socketEvt = finalStatus === 'completed' ? 'execution_completed' : 'execution_failed';

        await this._logEvent({
          executionId: finalExec._id,
          userId: finalExec.userId,
          agentName: 'Reporting Agent',
          eventType,
          message: finalExec.finalReport.summary,
        });
        this._emitEvent(io, finalExec._id, socketEvt, {
          status: finalStatus,
          summary: finalExec.finalReport.summary,
        });
      } else if (finalExec && finalExec.status === 'failed') {
        problem.status = 'failed';
        await problem.save();
        this._emitEvent(io, finalExec._id, 'execution_failed', {
          status: 'failed',
        });
      }
    } finally {
      await Execution.updateOne(
        { _id: executionId, 'activeLock.lockOwner': lockOwner },
        { $set: { 'activeLock.locked': false, 'activeLock.lockOwner': null } }
      );
      await executionQueue.releaseExecutionLease(executionId.toString(), lockOwner);
    }
  }

  async recoverInterruptedExecutions(io = null) {
    const recoveryOwner = `recovery_${process.pid}_${Date.now()}`;
    const isLeader = await executionQueue.acquireStartupRecoveryLock(recoveryOwner);
    if (!isLeader) {
      return 0;
    }

    // Expire any stale waiting_approval challenges on startup
    const waitingExpired = await Execution.find({
      status: 'waiting_approval',
      'pendingApproval.status': 'pending',
      'pendingApproval.expiresAt': { $lte: new Date() },
    });
    for (const staleExec of waitingExpired) {
      await approvalService._expireChallengeIfNeeded(staleExec, io);
    }

    const interrupted = await Execution.find({ status: 'running' });
    for (const exec of interrupted) {
      exec.activeLock = { locked: false, lockOwner: null };
      for (const inv of exec.toolInvocations) {
        if (inv.state === 'invoking') {
          inv.state = inv.isStateMutating ? 'outcome_unknown' : 'failed';
          inv.updatedAt = new Date();
        }
      }
      await exec.save();

      await this._logEvent({
        executionId: exec._id,
        userId: exec.userId,
        agentName: 'Recovery Agent',
        eventType: 'RECOVERY_ON_STARTUP',
        message: 'Recovered interrupted execution after server restart.',
      });

      await this.runExecutionLoop(exec._id, io);
    }
    return interrupted.length;
  }

  async getExecutions(userId, filter = {}) {
    return await Execution.find({ userId, ...filter })
      .populate('problemId', 'title category priority status')
      .sort({ createdAt: -1 });
  }

  async getExecutionById(executionId, userId) {
    const exec = await Execution.findOne({ _id: executionId, userId }).populate(
      'problemId',
      'title category priority status'
    );
    if (!exec) {
      const err = new Error('Execution not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    return exec;
  }

  async getExecutionTimeline(executionId, userId) {
    await this.getExecutionById(executionId, userId);
    return await ExecutionLog.find({ executionId, userId }).sort({ timestamp: 1 });
  }

  async pauseExecution(executionId, userId, io = null) {
    const exec = await this.getExecutionById(executionId, userId);
    if (exec.status !== 'running') {
      const err = new Error(`Cannot pause execution in status '${exec.status}'`);
      err.statusCode = 400;
      throw err;
    }
    exec.status = 'paused';
    await exec.save();

    await this._logEvent({
      executionId: exec._id,
      userId,
      agentName: 'Operator',
      eventType: 'EXECUTION_PAUSED',
      message: 'Execution paused by operator.',
    });
    this._emitEvent(io, exec._id, 'execution_paused', { status: 'paused' });
    return exec;
  }

  async resumeExecution(executionId, userId, io = null, { runSynchronously = false } = {}) {
    const exec = await this.getExecutionById(executionId, userId);
    if (exec.status !== 'paused') {
      const err = new Error(`Cannot resume execution in status '${exec.status}'`);
      err.statusCode = 400;
      throw err;
    }
    exec.status = 'running';
    await exec.save();

    await this._logEvent({
      executionId: exec._id,
      userId,
      agentName: 'Operator',
      eventType: 'EXECUTION_RESUMED',
      message: 'Execution resumed by operator.',
    });
    this._emitEvent(io, exec._id, 'execution_resumed', { status: 'running' });

    if (runSynchronously) {
      await this.runExecutionLoop(exec._id, io);
      return await Execution.findById(exec._id);
    }

    setImmediate(() => {
      this.runExecutionLoop(exec._id, io).catch((err) => {
        console.error(`[ExecutionService] Resume loop error:`, err.message);
      });
    });

    return exec;
  }

  async cancelExecution(executionId, userId, io = null) {
    const exec = await this.getExecutionById(executionId, userId);
    if (['completed', 'failed', 'cancelled'].includes(exec.status)) {
      const err = new Error(`Cannot cancel execution in terminal status '${exec.status}'`);
      err.statusCode = 400;
      throw err;
    }
    exec.status = 'cancelled';
    exec.completedAt = new Date();
    await exec.save();

    await Problem.updateOne({ _id: exec.problemId }, { $set: { status: 'paused' } });

    await this._logEvent({
      executionId: exec._id,
      userId,
      agentName: 'Operator',
      eventType: 'EXECUTION_CANCELLED',
      message: 'Execution cancelled by operator.',
    });
    this._emitEvent(io, exec._id, 'execution_failed', { status: 'cancelled' });
    return exec;
  }
}

module.exports = new ExecutionService();
