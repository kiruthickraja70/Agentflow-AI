const mongoose = require('mongoose');
const Task = require('../models/Task');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const aiGateway = require('./aiGatewayService');
const executionService = require('./executionService');
const notificationService = require('./notificationService');

const PRIORITY_WEIGHT = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

class TaskService {
  _emit(io, userId, eventName, payload) {
    if (io && userId) {
      io.to(`user_${userId.toString()}`).emit(eventName, payload);
    }
  }

  async _validateDependenciesAndCycles({ userId, taskId = null, dependencies = [], parentTaskId = null }) {
    const depIds = (dependencies || []).filter(Boolean).map(String);

    for (const id of depIds) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        const err = new Error(`Invalid dependency task ID: ${id}`);
        err.statusCode = 400;
        throw err;
      }
      if (taskId && id === String(taskId)) {
        const err = new Error('Circular dependency detected: a task cannot depend on itself.');
        err.statusCode = 400;
        throw err;
      }
    }

    if (parentTaskId) {
      if (!mongoose.Types.ObjectId.isValid(String(parentTaskId))) {
        const err = new Error('Invalid parent task ID');
        err.statusCode = 400;
        throw err;
      }
      if (taskId && String(parentTaskId) === String(taskId)) {
        const err = new Error('Circular hierarchy detected: a task cannot be its own parent.');
        err.statusCode = 400;
        throw err;
      }
      const parentExists = await Task.findOne({ _id: parentTaskId, userId }).select('_id');
      if (!parentExists) {
        const err = new Error('Parent task not found or unauthorized');
        err.statusCode = 404;
        throw err;
      }
    }

    if (depIds.length > 0) {
      const ownedDeps = await Task.find({ _id: { $in: depIds }, userId }).select('_id');
      if (ownedDeps.length !== depIds.length) {
        const err = new Error('One or more dependency tasks were not found or unauthorized');
        err.statusCode = 404;
        throw err;
      }
    }

    // BFS cycle detection if updating an existing task
    if (taskId && depIds.length > 0) {
      const targetStr = String(taskId);
      const visited = new Set();
      const queue = [...depIds];

      while (queue.length > 0) {
        const curr = queue.shift();
        if (curr === targetStr) {
          const err = new Error('Circular dependency detected across task dependency chain.');
          err.statusCode = 400;
          throw err;
        }
        if (visited.has(curr)) continue;
        visited.add(curr);

        const currTask = await Task.findOne({ _id: curr, userId }).select('dependencies');
        if (currTask && Array.isArray(currTask.dependencies)) {
          for (const nextDep of currTask.dependencies) {
            const nextStr = String(nextDep);
            if (!visited.has(nextStr)) queue.push(nextStr);
          }
        }
      }
    }
  }

  _enrichTaskFlags(taskDoc, depStatusMap) {
    const obj = taskDoc.toObject ? taskDoc.toObject() : { ...taskDoc };
    const depIds = (obj.dependencies || []).map((d) => String(d._id || d));
    const blockingTaskIds = depIds.filter((id) => depStatusMap.get(id) !== 'Completed');
    const isBlocked = blockingTaskIds.length > 0;
    const isOverdue = Boolean(
      obj.dueDate && new Date(obj.dueDate) < new Date() && obj.status !== 'Completed'
    );

    return {
      ...obj,
      isBlocked,
      isReady: !isBlocked && obj.status === 'Todo',
      isOverdue,
      blockingTaskIds,
    };
  }

  async createTask({ userId, actorName = 'User', data }, io = null) {
    await this._validateDependenciesAndCycles({
      userId,
      dependencies: data.dependencies || [],
      parentTaskId: data.parentTaskId || null,
    });

    const task = await Task.create({
      userId,
      title: data.title,
      description: data.description || '',
      assigneeType: data.assigneeType || 'agent',
      assignedToUserId: data.assignedToUserId || null,
      assignedAgent: data.assignedAgent || 'IT Support Agent',
      priority: data.priority || 'Medium',
      status: data.status || 'Todo',
      startDate: data.startDate || null,
      dueDate: data.dueDate || null,
      parentTaskId: data.parentTaskId || null,
      dependencies: data.dependencies || [],
      attachments: data.attachments || [],
      activityHistory: [
        {
          actorId: userId,
          actorName,
          action: 'TASK_CREATED',
          details: `Created task with priority ${data.priority || 'Medium'}`,
        },
      ],
    });

    this._emit(io, userId, 'task_created', task);
    if (task.assignedToUserId && String(task.assignedToUserId) !== String(userId)) {
      await notificationService.createNotification(
        {
          userId: task.assignedToUserId,
          type: 'task_assigned',
          title: 'New Task Assigned',
          message: `You were assigned task "${task.title}".`,
          relatedEntityType: 'task',
          relatedEntityId: task._id,
        },
        io
      );
    }

    return this.getTaskById(task._id, userId);
  }

  async getTasks(userId, { status, priority, search, sortBy = 'createdAt', order = 'desc' } = {}) {
    const query = {
      $or: [{ userId }, { assignedToUserId: userId }],
    };
    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (search && search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$and = [{ $or: [{ title: regex }, { description: regex }, { assignedAgent: regex }] }];
    }

    const tasks = await Task.find(query)
      .populate('dependencies', 'title status priority')
      .populate('parentTaskId', 'title status');

    const allTasksForStatus = await Task.find({ userId }).select('_id status');
    const depStatusMap = new Map(allTasksForStatus.map((t) => [String(t._id), t.status]));

    let enriched = tasks.map((t) => this._enrichTaskFlags(t, depStatusMap));

    const dir = order === 'asc' ? 1 : -1;
    enriched.sort((a, b) => {
      if (sortBy === 'priority') {
        return ((PRIORITY_WEIGHT[a.priority] || 0) - (PRIORITY_WEIGHT[b.priority] || 0)) * dir;
      }
      if (sortBy === 'dueDate') {
        const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
        return (da - db) * dir;
      }
      if (sortBy === 'status') {
        return String(a.status).localeCompare(String(b.status)) * dir;
      }
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
    });

    return enriched;
  }

  async getTaskById(taskId, userId) {
    const task = await Task.findOne({
      _id: taskId,
      $or: [{ userId }, { assignedToUserId: userId }],
    })
      .populate('dependencies', 'title status priority')
      .populate('parentTaskId', 'title status');

    if (!task) {
      const err = new Error('Task not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    const allTasks = await Task.find({ userId: task.userId }).select('_id status');
    const depStatusMap = new Map(allTasks.map((t) => [String(t._id), t.status]));
    return this._enrichTaskFlags(task, depStatusMap);
  }

  async updateTask(taskId, userId, actorName, updates, io = null) {
    const task = await Task.findOne({ _id: taskId, userId });
    if (!task) {
      const err = new Error('Task not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    if (updates.dependencies !== undefined || updates.parentTaskId !== undefined) {
      await this._validateDependenciesAndCycles({
        userId,
        taskId: task._id,
        dependencies: updates.dependencies !== undefined ? updates.dependencies : task.dependencies,
        parentTaskId: updates.parentTaskId !== undefined ? updates.parentTaskId : task.parentTaskId,
      });
    }

    const allowedFields = [
      'title',
      'description',
      'assigneeType',
      'assignedToUserId',
      'assignedAgent',
      'priority',
      'status',
      'startDate',
      'dueDate',
      'parentTaskId',
      'dependencies',
      'attachments',
    ];

    const changed = [];
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        task[field] = updates[field];
        changed.push(field);
      }
    }

    if (updates.status === 'Completed' && !task.completedAt) {
      task.completedAt = new Date();
    } else if (updates.status && updates.status !== 'Completed') {
      task.completedAt = null;
    }

    task.activityHistory.push({
      actorId: userId,
      actorName: actorName || 'User',
      action: 'TASK_UPDATED',
      details: `Updated fields: ${changed.join(', ') || 'none'}`,
    });

    await task.save();

    const enriched = await this.getTaskById(task._id, userId);
    this._emit(io, userId, 'task_updated', enriched);

    if (updates.status) {
      await notificationService.createNotification(
        {
          userId,
          type: 'task_status',
          title: `Task ${updates.status}`,
          message: `Task "${task.title}" is now ${updates.status}.`,
          relatedEntityType: 'task',
          relatedEntityId: task._id,
        },
        io
      );
    }

    return enriched;
  }

  async addComment(taskId, userId, authorName, text, io = null) {
    const task = await Task.findOne({
      _id: taskId,
      $or: [{ userId }, { assignedToUserId: userId }],
    });
    if (!task) {
      const err = new Error('Task not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    if (!text || !String(text).trim()) {
      const err = new Error('Comment text is required');
      err.statusCode = 400;
      throw err;
    }

    task.comments.push({
      userId,
      authorName: authorName || 'User',
      text: String(text).trim(),
    });
    task.activityHistory.push({
      actorId: userId,
      actorName: authorName || 'User',
      action: 'COMMENT_ADDED',
      details: String(text).trim().slice(0, 120),
    });

    await task.save();
    const enriched = await this.getTaskById(task._id, task.userId);
    this._emit(io, task.userId, 'task_updated', enriched);
    return enriched;
  }

  async deleteTask(taskId, userId, io = null) {
    const task = await Task.findOne({ _id: taskId, userId });
    if (!task) {
      const err = new Error('Task not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    // Remove deleted task from any downstream tasks' dependencies
    await Task.updateMany(
      { userId, dependencies: task._id },
      { $pull: { dependencies: task._id } }
    );
    await Task.deleteOne({ _id: task._id, userId });

    this._emit(io, userId, 'task_deleted', { taskId: String(task._id) });
    return { deletedId: task._id };
  }

  async executeTask(taskId, userId, actorName = 'User', io = null) {
    const task = await Task.findOne({ _id: taskId, userId });
    if (!task) {
      const err = new Error('Task not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    // Enforce dependency-aware execution
    if (task.dependencies && task.dependencies.length > 0) {
      const prereqs = await Task.find({ _id: { $in: task.dependencies }, userId }).select(
        '_id title status'
      );
      const incomplete = prereqs.filter((p) => p.status !== 'Completed');
      if (incomplete.length > 0) {
        const err = new Error(
          `Task is blocked by incomplete prerequisite(s): ${incomplete.map((i) => i.title).join(', ')}`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    task.status = 'In Progress';
    task.activityHistory.push({
      actorId: userId,
      actorName,
      action: 'EXECUTION_STARTED',
      details: `Dispatched to ${task.assignedAgent || 'Auto-Routed Specialist'}`,
    });
    await task.save();
    this._emit(io, userId, 'task_updated', await this.getTaskById(task._id, userId));

    const routed = await aiGateway.routeAgentTask({
      task: `${task.title}. ${task.description}`.trim(),
      preferred_agent: task.assigneeType === 'agent' ? task.assignedAgent : null,
      context: {
        user_id: String(userId),
        description: task.description || task.title,
      },
    });

    const problem = await Problem.create({
      userId,
      title: `Task: ${task.title}`,
      description: task.description || task.title,
      category: 'general',
      status: 'planned',
      selectedAgents: [routed.agent_name],
    });

    const plan = await ExecutionPlan.create({
      problemId: problem._id,
      userId,
      planId: `task_plan_${Date.now()}`,
      selectedAgents: [routed.agent_name],
      steps: [
        {
          stepNumber: 1,
          agent: routed.agent_name,
          action: task.title,
          description: task.description || task.title,
          dependsOn: [],
          requiresApproval: Boolean(routed.requires_approval),
          approvalReason: routed.requires_approval
            ? `Human approval required for ${routed.tool_name}`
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

    const execution = await executionService.startExecution(problem._id, userId, io, {
      runSynchronously: true,
    });
    const refreshedExec = await executionService.getExecutionById(execution._id, userId);

    task.lastExecutionId = refreshedExec._id;
    if (refreshedExec.status === 'completed') {
      task.status = 'Completed';
      task.completedAt = new Date();
    } else if (refreshedExec.status === 'waiting_approval') {
      task.status = 'Waiting for Approval';
      await notificationService.createNotification(
        {
          userId,
          type: 'approval_required',
          title: 'Approval Required',
          message: `Task "${task.title}" requires human approval before continuing.`,
          relatedEntityType: 'execution',
          relatedEntityId: refreshedExec._id,
        },
        io
      );
    } else {
      task.status = 'Failed';
    }

    task.activityHistory.push({
      actorId: userId,
      actorName: routed.agent_name,
      action: 'EXECUTION_UPDATED',
      details: `Execution status: ${refreshedExec.status}`,
    });
    await task.save();

    const enrichedTask = await this.getTaskById(task._id, userId);
    this._emit(io, userId, 'task_updated', enrichedTask);

    return {
      task: enrichedTask,
      execution: refreshedExec,
    };
  }
}

module.exports = new TaskService();
