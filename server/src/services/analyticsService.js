const Task = require('../models/Task');
const Workflow = require('../models/Workflow');
const Execution = require('../models/Execution');

class AnalyticsService {
  async getUserAnalytics(userId) {
    const now = new Date();

    const [tasks, workflows, executions] = await Promise.all([
      Task.find({ userId }).select('status priority dueDate assignedAgent'),
      Workflow.find({ userId }).select('runCount successCount failureCount'),
      Execution.find({ userId }).select('status createdAt completedAt stepResults'),
    ]);

    const taskStats = {
      total: tasks.length,
      completed: tasks.filter((t) => t.status === 'Completed').length,
      pending: tasks.filter((t) => t.status === 'Todo').length,
      inProgress: tasks.filter((t) => t.status === 'In Progress').length,
      waitingApproval: tasks.filter((t) => t.status === 'Waiting for Approval').length,
      failed: tasks.filter((t) => t.status === 'Failed').length,
      overdue: tasks.filter((t) => t.dueDate && new Date(t.dueDate) < now && t.status !== 'Completed').length,
    };

    const completedExecs = executions.filter((e) => e.status === 'completed');
    const failedExecs = executions.filter((e) => e.status === 'failed');
    const finishedCount = completedExecs.length + failedExecs.length;
    const workflowSuccessRate =
      finishedCount > 0 ? Math.round((completedExecs.length / finishedCount) * 1000) / 10 : 0;

    const durationsMs = executions
      .filter((e) => e.completedAt && e.createdAt)
      .map((e) => Math.max(0, new Date(e.completedAt).getTime() - new Date(e.createdAt).getTime()));

    const avgExecutionDurationMs =
      durationsMs.length > 0
        ? Math.round(durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length)
        : 0;

    const agentMap = new Map();
    for (const exec of executions) {
      for (const sr of exec.stepResults || []) {
        const agentName = sr.agent || 'Unknown';
        const cur = agentMap.get(agentName) || {
          agent: agentName,
          totalSteps: 0,
          completedSteps: 0,
          failedSteps: 0,
          totalDurationMs: 0,
        };
        cur.totalSteps += 1;
        if (sr.status === 'completed') cur.completedSteps += 1;
        if (sr.status === 'failed') cur.failedSteps += 1;
        cur.totalDurationMs += Number(sr.durationMs || 0);
        agentMap.set(agentName, cur);
      }
    }

    const agentActivity = Array.from(agentMap.values()).map((a) => ({
      ...a,
      avgDurationMs: a.totalSteps > 0 ? Math.round(a.totalDurationMs / a.totalSteps) : 0,
    }));

    return {
      tasks: taskStats,
      workflows: {
        totalWorkflows: workflows.length,
        totalExecutions: executions.length,
        completedExecutions: completedExecs.length,
        failedExecutions: failedExecs.length,
        successRate: workflowSuccessRate,
        avgExecutionDurationMs,
      },
      agentActivity,
    };
  }
}

module.exports = new AnalyticsService();
