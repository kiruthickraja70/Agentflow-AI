const Workflow = require('../models/Workflow');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const Execution = require('../models/Execution');
const aiGateway = require('./aiGatewayService');
const executionService = require('./executionService');
const notificationService = require('./notificationService');

const WORKFLOW_TEMPLATES = [
  {
    templateKey: 'incident_triage_and_notify',
    name: 'IT Incident Triage & Client Notification',
    description: 'Diagnoses MongoDB connectivity, analyzes error context, drafts an email, and requests approval before sending.',
    category: 'it_support',
    steps: [
      {
        stepNumber: 1,
        name: 'Database Health Probe',
        agent: 'IT Support Agent',
        action: 'Check mongodb database health',
        description: 'Run safe local database diagnostic on MongoDB port 27017',
        dependsOn: [],
        requiresApproval: false,
        retryPolicy: { maxRetries: 2, backoffSeconds: 2 },
      },
      {
        stepNumber: 2,
        name: 'Draft Incident Update',
        agent: 'Email Agent',
        action: 'Draft incident status update email',
        description: 'Prepare status response based on diagnostics',
        dependsOn: [1],
        requiresApproval: false,
        retryPolicy: { maxRetries: 1, backoffSeconds: 2 },
      },
      {
        stepNumber: 3,
        name: 'Send Approved Update',
        agent: 'Email Agent',
        action: 'Send status email to stakeholders',
        description: 'Dispatch email after human approval gate',
        dependsOn: [2],
        requiresApproval: true,
        approvalReason: 'External email dispatch requires operator authorization',
        retryPolicy: { maxRetries: 1, backoffSeconds: 2 },
      },
    ],
  },
  {
    templateKey: 'business_kpi_pipeline',
    name: 'Business Metrics & Executive Report',
    description: 'Computes KPI metrics and chart-ready datasets from operational records.',
    category: 'business_ops',
    steps: [
      {
        stepNumber: 1,
        name: 'Analyze Operational Metrics',
        agent: 'Business Agent',
        action: 'Analyze business metrics report',
        description: 'Compute sum, average, min, max, and chart-ready series',
        dependsOn: [],
        requiresApproval: false,
        retryPolicy: { maxRetries: 2, backoffSeconds: 2 },
      },
    ],
  },
  {
    templateKey: 'career_readiness_pipeline',
    name: 'Career Skill Gap & Interview Prep',
    description: 'Evaluates resume against target role, detects skill gaps, and builds interview questions.',
    category: 'career',
    steps: [
      {
        stepNumber: 1,
        name: 'Resume & Skill Gap Analysis',
        agent: 'Career Agent',
        action: 'Evaluate resume skill gaps and interview questions',
        description: 'Generate role match score and interview prep guide',
        dependsOn: [],
        requiresApproval: false,
        retryPolicy: { maxRetries: 1, backoffSeconds: 2 },
      },
    ],
  },
];

class WorkflowService {
  _emit(io, userId, eventName, payload) {
    if (io && userId) {
      io.to(`user_${userId.toString()}`).emit(eventName, payload);
    }
  }

  getTemplates() {
    return WORKFLOW_TEMPLATES;
  }

  validateWorkflowSteps(steps = []) {
    if (!Array.isArray(steps) || steps.length === 0) {
      const err = new Error('Workflow must contain at least one step');
      err.statusCode = 400;
      throw err;
    }

    const stepMap = new Map();
    for (const s of steps) {
      if (!s.stepNumber || !s.agent || !s.action) {
        const err = new Error('Each workflow step requires stepNumber, agent, and action');
        err.statusCode = 400;
        throw err;
      }
      if (stepMap.has(s.stepNumber)) {
        const err = new Error(`Duplicate stepNumber ${s.stepNumber} in workflow`);
        err.statusCode = 400;
        throw err;
      }
      stepMap.set(s.stepNumber, s);
    }

    // Validate references and detect cycles via DFS
    for (const s of steps) {
      for (const dep of s.dependsOn || []) {
        if (!stepMap.has(dep)) {
          const err = new Error(`Step ${s.stepNumber} depends on non-existent step ${dep}`);
          err.statusCode = 400;
          throw err;
        }
        if (dep === s.stepNumber) {
          const err = new Error(`Circular dependency: step ${s.stepNumber} cannot depend on itself`);
          err.statusCode = 400;
          throw err;
        }
      }
    }

    const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
    const dfs = (num) => {
      state.set(num, 1);
      const step = stepMap.get(num);
      for (const dep of step.dependsOn || []) {
        const st = state.get(dep) || 0;
        if (st === 1) {
          const err = new Error('Circular dependency detected in workflow steps');
          err.statusCode = 400;
          throw err;
        }
        if (st === 0) dfs(dep);
      }
      state.set(num, 2);
    };

    for (const num of stepMap.keys()) {
      if ((state.get(num) || 0) === 0) dfs(num);
    }
  }

  _evaluateCondition(condition, context = {}) {
    if (!condition || !condition.enabled) return true;
    const rawVal = context[condition.field];
    const target = condition.value || '';
    const op = condition.operator || 'equals';

    if (op === 'exists') return rawVal !== undefined && rawVal !== null && String(rawVal).length > 0;
    if (op === 'equals') return String(rawVal ?? '') === String(target);
    if (op === 'not_equals') return String(rawVal ?? '') !== String(target);
    if (op === 'contains') return String(rawVal ?? '').toLowerCase().includes(String(target).toLowerCase());
    return true;
  }

  async createWorkflow({ userId, data }) {
    this.validateWorkflowSteps(data.steps);
    return await Workflow.create({
      userId,
      name: data.name,
      description: data.description || '',
      category: data.category || 'general',
      isTemplate: Boolean(data.isTemplate),
      templateKey: data.templateKey || null,
      status: data.status || 'active',
      steps: data.steps,
    });
  }

  async getWorkflows(userId) {
    return await Workflow.find({ userId }).sort({ updatedAt: -1 });
  }

  async getWorkflowById(workflowId, userId) {
    const wf = await Workflow.findOne({ _id: workflowId, userId });
    if (!wf) {
      const err = new Error('Workflow not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    return wf;
  }

  async updateWorkflow(workflowId, userId, updates) {
    const wf = await this.getWorkflowById(workflowId, userId);
    if (updates.steps !== undefined) {
      this.validateWorkflowSteps(updates.steps);
      wf.steps = updates.steps;
    }
    if (updates.name !== undefined) wf.name = updates.name;
    if (updates.description !== undefined) wf.description = updates.description;
    if (updates.category !== undefined) wf.category = updates.category;
    if (updates.status !== undefined) wf.status = updates.status;

    await wf.save();
    return wf;
  }

  async deleteWorkflow(workflowId, userId) {
    const deleted = await Workflow.findOneAndDelete({ _id: workflowId, userId });
    if (!deleted) {
      const err = new Error('Workflow not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    return { deletedId: deleted._id };
  }

  _isStaleDefaultMongoStep(wf, overrideText = '') {
    const steps = wf?.steps || [];
    if (steps.length !== 1) return false;
    const onlyAction = String(steps[0]?.action || '').trim().toLowerCase();
    if (onlyAction !== 'check mongodb database health') return false;

    const combined = `${wf.name || ''} ${wf.description || ''} ${overrideText || ''}`.toLowerCase();
    const isActuallyItMongo =
      wf.category === 'it_support' &&
      /\b(mongo|mongodb|database|db|27017|health)\b/.test(combined);
    return !isActuallyItMongo && (Boolean(combined.trim()) || wf.category !== 'it_support');
  }

  async executeWorkflow(workflowId, userId, io = null, { sync = true, context = {}, autoPlan = false, task = '' } = {}) {
    const wf = await this.getWorkflowById(workflowId, userId);
    const requestText = String(task || context.description || wf.description || wf.name || '').trim();
    const shouldReplan = Boolean(autoPlan) || Boolean(task && task.trim()) || this._isStaleDefaultMongoStep(wf, requestText);

    let planSteps;
    let resolvedCategory = wf.category || 'general';
    let problemTitle = `Workflow: ${wf.name}`;
    let problemDescription = requestText || `Automated workflow run for ${wf.name}`;

    if (shouldReplan) {
      const analysis = await aiGateway.analyzeProblem({
        problemId: `wf_${wf._id}_${Date.now()}`,
        title: wf.name,
        description: problemDescription,
        category: wf.category || 'general',
        attachments: [],
      });
      resolvedCategory = analysis.category || (wf.category && wf.category !== 'general' ? wf.category : 'general');
      const aiPlan = await aiGateway.generatePlan({
        problemId: `wf_${wf._id}_${Date.now()}`,
        title: wf.name,
        description: problemDescription,
        category: resolvedCategory,
        requirements: analysis.requirements || [],
        clarificationAnswers: {},
      });
      planSteps = (aiPlan.steps || []).map((s) => ({
        stepNumber: s.step_number,
        agent: s.agent,
        action: s.action,
        description: s.description || s.action,
        dependsOn: s.depends_on || [],
        requiresApproval: Boolean(s.requires_approval),
        approvalReason: s.approval_reason || null,
        toolName: null,
        toolParams: null,
        status: 'approved',
      }));
    } else {
      this.validateWorkflowSteps(wf.steps);

      // Filter steps using conditional branching evaluation
      const activeSteps = [];
      const activeSet = new Set();
      for (const step of wf.steps) {
        if (this._evaluateCondition(step.condition, context)) {
          activeSteps.push(step);
          activeSet.add(step.stepNumber);
        }
      }

      if (activeSteps.length === 0) {
        const err = new Error('No workflow steps matched the conditional execution rules');
        err.statusCode = 400;
        throw err;
      }

      planSteps = activeSteps.map((s) => ({
        stepNumber: s.stepNumber,
        agent: s.agent,
        action: s.action,
        description: s.description || s.name || s.action,
        dependsOn: (s.dependsOn || []).filter((d) => activeSet.has(d)),
        requiresApproval: Boolean(s.requiresApproval),
        approvalReason: s.approvalReason || (s.requiresApproval ? `Approval required for ${s.name}` : null),
        toolName: s.toolName || null,
        toolParams: s.toolParams || null,
        status: 'approved',
      }));
    }

    const problem = await Problem.create({
      userId,
      title: problemTitle,
      description: problemDescription,
      category: resolvedCategory,
      status: 'planned',
      selectedAgents: [...new Set(planSteps.map((s) => s.agent))],
    });

    const plan = await ExecutionPlan.create({
      problemId: problem._id,
      userId,
      planId: `wf_plan_${wf._id}_${Date.now()}`,
      selectedAgents: [...new Set(planSteps.map((s) => s.agent))],
      steps: planSteps,
      requiresHumanApproval: planSteps.some((s) => s.requiresApproval),
      isApproved: true,
      approvedAt: new Date(),
      status: 'approved',
    });

    problem.executionPlanId = plan._id;
    await problem.save();

    const execution = await executionService.startExecution(problem._id, userId, io, {
      runSynchronously: sync,
    });
    const refreshed = await executionService.getExecutionById(execution._id, userId);

    wf.runCount += 1;
    wf.lastRunAt = new Date();
    wf.lastExecutionId = refreshed._id;
    wf.executionIds.push(refreshed._id);

    if (refreshed.status === 'completed') {
      wf.successCount += 1;
      await notificationService.createNotification(
        {
          userId,
          type: 'workflow_completed',
          title: 'Workflow Completed',
          message: `Workflow "${wf.name}" completed successfully.`,
          relatedEntityType: 'workflow',
          relatedEntityId: wf._id,
        },
        io
      );
    } else if (refreshed.status === 'waiting_approval') {
      await notificationService.createNotification(
        {
          userId,
          type: 'approval_required',
          title: 'Workflow Awaiting Approval',
          message: `Workflow "${wf.name}" paused for human approval.`,
          relatedEntityType: 'execution',
          relatedEntityId: refreshed._id,
        },
        io
      );
    } else if (refreshed.status === 'failed') {
      wf.failureCount += 1;
      await notificationService.createNotification(
        {
          userId,
          type: 'workflow_failed',
          title: 'Workflow Failed',
          message: `Workflow "${wf.name}" failed during execution.`,
          relatedEntityType: 'workflow',
          relatedEntityId: wf._id,
        },
        io
      );
    }

    await wf.save();
    this._emit(io, userId, 'workflow_updated', wf);

    return {
      workflow: wf,
      execution: refreshed,
    };
  }

  async getWorkflowHistory(workflowId, userId) {
    const wf = await this.getWorkflowById(workflowId, userId);
    if (!wf.executionIds || wf.executionIds.length === 0) return [];
    return await Execution.find({ _id: { $in: wf.executionIds }, userId }).sort({ createdAt: -1 });
  }
}

module.exports = new WorkflowService();
