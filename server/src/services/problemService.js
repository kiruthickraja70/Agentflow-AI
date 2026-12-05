const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const aiGateway = require('./aiGatewayService');

class ProblemService {
  async createProblem({ userId, title, description, category, priority, attachments = [] }) {
    const problem = await Problem.create({
      userId,
      title,
      description,
      category: category || 'general',
      priority: priority || 'medium',
      attachments,
      status: 'submitted',
    });

    return problem;
  }

  async getUserProblems(userId, filter = {}) {
    return await Problem.find({ userId, ...filter })
      .populate('executionPlanId')
      .sort({ createdAt: -1 });
  }

  async getProblemById(problemId, userId) {
    const problem = await Problem.findOne({ _id: problemId, userId }).populate('executionPlanId');
    if (!problem) {
      const error = new Error('Problem not found or unauthorized access');
      error.statusCode = 404;
      throw error;
    }
    return problem;
  }

  async analyzeProblem(problemId, userId) {
    const problem = await this.getProblemById(problemId, userId);

    problem.status = 'analyzing';
    await problem.save();

    try {
      const analysis = await aiGateway.analyzeProblem({
        problemId: problem._id,
        title: problem.title,
        description: problem.description,
        category: problem.category,
        attachments: problem.attachments,
      });

      // Update problem with detected category and agents
      if (analysis.category && problem.category === 'general') {
        problem.category = analysis.category;
      }
      problem.selectedAgents = analysis.recommended_specialists || [];
      await problem.save();

      return {
        problem,
        analysis,
      };
    } catch (err) {
      problem.status = 'failed';
      await problem.save();
      throw err;
    }
  }

  async generatePlan(problemId, userId, { clarificationAnswers = {} } = {}) {
    const problem = await this.getProblemById(problemId, userId);

    // Get analysis first if not already analyzed
    const analysis = await aiGateway.analyzeProblem({
      problemId: problem._id,
      title: problem.title,
      description: problem.description,
      category: problem.category,
      attachments: problem.attachments,
    });

    const aiPlan = await aiGateway.generatePlan({
      problemId: problem._id,
      title: problem.title,
      description: problem.description,
      category: analysis.category || problem.category,
      requirements: analysis.requirements || [],
      clarificationAnswers,
    });

    // Transform steps for Mongoose schema
    const steps = (aiPlan.steps || []).map((s) => ({
      stepNumber: s.step_number,
      agent: s.agent,
      action: s.action,
      description: s.description,
      dependsOn: s.depends_on || [],
      requiresApproval: s.requires_approval || false,
      approvalReason: s.approval_reason || null,
      status: 'pending',
    }));

    // Create or update ExecutionPlan in MongoDB
    let plan = await ExecutionPlan.findOne({ problemId: problem._id });
    if (plan) {
      plan.planId = aiPlan.plan_id;
      plan.selectedAgents = aiPlan.selected_agents || [];
      plan.steps = steps;
      plan.estimatedDurationSeconds = aiPlan.estimated_duration_seconds;
      plan.requiresHumanApproval = aiPlan.requires_human_approval;
      plan.approvalSummary = aiPlan.approval_summary;
      plan.status = 'draft';
      plan.isApproved = false;
      await plan.save();
    } else {
      plan = await ExecutionPlan.create({
        problemId: problem._id,
        userId,
        planId: aiPlan.plan_id,
        selectedAgents: aiPlan.selected_agents || [],
        steps,
        estimatedDurationSeconds: aiPlan.estimated_duration_seconds,
        requiresHumanApproval: aiPlan.requires_human_approval,
        approvalSummary: aiPlan.approval_summary,
        status: 'draft',
      });
    }

    problem.executionPlanId = plan._id;
    problem.selectedAgents = plan.selectedAgents;
    problem.status = 'planned';
    await problem.save();

    return {
      problem,
      plan,
      analysis,
    };
  }

  async approvePlan(problemId, userId) {
    const problem = await this.getProblemById(problemId, userId);
    if (!problem.executionPlanId) {
      const error = new Error('No execution plan formulated for this problem yet');
      error.statusCode = 400;
      throw error;
    }

    const plan = await ExecutionPlan.findOne({ _id: problem.executionPlanId, userId });
    if (!plan) {
      const error = new Error('Execution plan not found or unauthorized');
      error.statusCode = 404;
      throw error;
    }

    plan.isApproved = true;
    plan.status = 'approved';
    plan.approvedAt = new Date();
    await plan.save();

    return {
      success: true,
      message: 'Execution plan approved. Ready for execution in Phase 3.',
      plan,
      problem,
    };
  }
}

module.exports = new ProblemService();
