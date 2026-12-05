const executionService = require('../services/executionService');
const { approvalService } = require('../services/approvalService');

const startExecution = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const runSync = req.query.sync === 'true';
    const execution = await executionService.startExecution(
      req.params.id,
      req.user._id,
      io,
      { runSynchronously: runSync }
    );
    res.status(202).json({
      success: true,
      data: execution,
      message: 'Execution initiated',
    });
  } catch (error) {
    next(error);
  }
};

const getExecutions = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.problemId) filter.problemId = req.query.problemId;

    const executions = await executionService.getExecutions(req.user._id, filter);
    res.status(200).json({
      success: true,
      count: executions.length,
      data: executions,
    });
  } catch (error) {
    next(error);
  }
};

const getExecutionById = async (req, res, next) => {
  try {
    const execution = await executionService.getExecutionById(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: execution,
    });
  } catch (error) {
    next(error);
  }
};

const getExecutionTimeline = async (req, res, next) => {
  try {
    const timeline = await executionService.getExecutionTimeline(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      count: timeline.length,
      data: timeline,
    });
  } catch (error) {
    next(error);
  }
};

const pauseExecution = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const execution = await executionService.pauseExecution(req.params.id, req.user._id, io);
    res.status(200).json({
      success: true,
      data: execution,
      message: 'Execution paused',
    });
  } catch (error) {
    next(error);
  }
};

const resumeExecution = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const runSync = req.query.sync === 'true';
    const execution = await executionService.resumeExecution(
      req.params.id,
      req.user._id,
      io,
      { runSynchronously: runSync }
    );
    res.status(200).json({
      success: true,
      data: execution,
      message: 'Execution resumed',
    });
  } catch (error) {
    next(error);
  }
};

const cancelExecution = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const execution = await executionService.cancelExecution(req.params.id, req.user._id, io);
    res.status(200).json({
      success: true,
      data: execution,
      message: 'Execution cancelled',
    });
  } catch (error) {
    next(error);
  }
};

const getPendingApproval = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const approval = await approvalService.getPendingApproval(req.params.id, req.user._id, io);
    res.status(200).json({
      success: true,
      data: approval,
    });
  } catch (error) {
    next(error);
  }
};

const approveStep = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const runSync = req.query.sync === 'true';
    const approvedExec = await approvalService.approveStep(
      req.params.id,
      req.user._id,
      {
        approvalToken: req.body.approvalToken,
        stepNumber: req.body.stepNumber,
        toolName: req.body.toolName,
        toolInput: req.body.toolInput,
      },
      io
    );

    if (runSync) {
      await executionService.runExecutionLoop(approvedExec._id, io);
      const updated = await executionService.getExecutionById(approvedExec._id, req.user._id);
      return res.status(200).json({
        success: true,
        data: updated,
        message: 'Step approved and execution resumed',
      });
    }

    setImmediate(() => {
      executionService.runExecutionLoop(approvedExec._id, io).catch((err) => {
        console.error(`[ApprovalResume] Error resuming execution ${approvedExec._id}:`, err.message);
      });
    });

    res.status(200).json({
      success: true,
      data: approvedExec,
      message: 'Step approved and execution resuming',
    });
  } catch (error) {
    next(error);
  }
};

const rejectStep = async (req, res, next) => {
  try {
    const io = req.app.get('io');
    const rejectedExec = await approvalService.rejectStep(
      req.params.id,
      req.user._id,
      {
        stepNumber: req.body.stepNumber,
        reason: req.body.reason,
      },
      io
    );

    res.status(200).json({
      success: true,
      data: rejectedExec,
      message: 'Step rejected and execution halted',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  startExecution,
  getExecutions,
  getExecutionById,
  getExecutionTimeline,
  pauseExecution,
  resumeExecution,
  cancelExecution,
  getPendingApproval,
  approveStep,
  rejectStep,
};
