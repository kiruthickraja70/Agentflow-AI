const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const Document = require('../models/Document');
const aiGateway = require('../services/aiGatewayService');
const executionService = require('../services/executionService');

const AGENT_TO_CATEGORY = {
  it_support: 'it_support',
  email: 'email_task',
  document: 'document_intelligence',
  business: 'business_ops',
  career: 'career',
};

const getAgents = async (req, res, next) => {
  try {
    const result = await aiGateway.getAgents();
    res.status(200).json({
      success: true,
      count: result.count || (result.agents ? result.agents.length : 0),
      data: result.agents || [],
    });
  } catch (error) {
    next(error);
  }
};

const executeAgentTask = async (req, res, next) => {
  try {
    const { task, preferredAgent = null, context = {} } = req.body || {};
    const trimmedTask = String(task || '').trim();
    if (!trimmedTask) {
      return res.status(400).json({
        success: false,
        message: 'Task description is required',
      });
    }

    const safeContext = {
      ...(typeof context === 'object' && context !== null ? context : {}),
      user_id: String(req.user._id),
      description: trimmedTask,
    };

    // Enforce strict user ownership if document_ids are supplied
    if (Array.isArray(safeContext.document_ids) && safeContext.document_ids.length > 0) {
      const owned = await Document.find({
        _id: { $in: safeContext.document_ids },
        userId: req.user._id,
      }).select('_id');
      if (owned.length !== safeContext.document_ids.length) {
        return res.status(404).json({
          success: false,
          message: 'One or more referenced documents were not found or unauthorized',
        });
      }
    }

    const routed = await aiGateway.routeAgentTask({
      task: trimmedTask,
      preferred_agent: preferredAgent || null,
      context: safeContext,
    });

    const category = AGENT_TO_CATEGORY[routed.agent_id] || 'general';
    const problem = await Problem.create({
      userId: req.user._id,
      title: `${routed.agent_name}: ${trimmedTask.slice(0, 70)}`,
      description: trimmedTask,
      category,
      status: 'planned',
      selectedAgents: [routed.agent_name],
    });

    const plan = await ExecutionPlan.create({
      problemId: problem._id,
      userId: req.user._id,
      planId: `agent_plan_${Date.now()}`,
      selectedAgents: [routed.agent_name],
      steps: [
        {
          stepNumber: 1,
          agent: routed.agent_name,
          action: trimmedTask.slice(0, 120),
          description: trimmedTask,
          dependsOn: [],
          requiresApproval: Boolean(routed.requires_approval),
          approvalReason: routed.requires_approval
            ? `Human approval required before executing ${routed.tool_name}`
            : null,
          toolName: routed.tool_name,
          toolParams: routed.tool_params,
          status: 'approved',
        },
      ],
      requiresHumanApproval: Boolean(routed.requires_approval),
      isApproved: true,
      approvedAt: new Date(),
      status: 'approved',
    });

    problem.executionPlanId = plan._id;
    await problem.save();

    const io = req.app.get('io');
    const execution = await executionService.startExecution(problem._id, req.user._id, io, {
      runSynchronously: true,
    });

    const refreshed = await executionService.getExecutionById(execution._id, req.user._id);

    res.status(200).json({
      success: true,
      data: {
        routed,
        problemId: problem._id,
        execution: refreshed,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAgents,
  executeAgentTask,
};
