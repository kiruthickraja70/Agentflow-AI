const workflowService = require('../services/workflowService');

const getTemplates = async (req, res) => {
  const templates = workflowService.getTemplates();
  res.status(200).json({ success: true, count: templates.length, data: templates });
};

const createWorkflow = async (req, res, next) => {
  try {
    if (!req.body?.name || !String(req.body.name).trim()) {
      return res.status(400).json({ success: false, message: 'Workflow name is required' });
    }
    const wf = await workflowService.createWorkflow({ userId: req.user._id, data: req.body });
    res.status(201).json({ success: true, data: wf });
  } catch (error) {
    next(error);
  }
};

const getWorkflows = async (req, res, next) => {
  try {
    const workflows = await workflowService.getWorkflows(req.user._id);
    res.status(200).json({ success: true, count: workflows.length, data: workflows });
  } catch (error) {
    next(error);
  }
};

const getWorkflowById = async (req, res, next) => {
  try {
    const wf = await workflowService.getWorkflowById(req.params.id, req.user._id);
    res.status(200).json({ success: true, data: wf });
  } catch (error) {
    next(error);
  }
};

const updateWorkflow = async (req, res, next) => {
  try {
    const wf = await workflowService.updateWorkflow(req.params.id, req.user._id, req.body);
    res.status(200).json({ success: true, data: wf });
  } catch (error) {
    next(error);
  }
};

const deleteWorkflow = async (req, res, next) => {
  try {
    const result = await workflowService.deleteWorkflow(req.params.id, req.user._id);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const executeWorkflow = async (req, res, next) => {
  try {
    const sync = req.query.sync !== 'false';
    const result = await workflowService.executeWorkflow(
      req.params.id,
      req.user._id,
      req.app.get('io'),
      {
        sync,
        context: req.body?.context || {},
        autoPlan: Boolean(req.body?.autoPlan),
        task: req.body?.task || '',
      }
    );
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const getWorkflowHistory = async (req, res, next) => {
  try {
    const history = await workflowService.getWorkflowHistory(req.params.id, req.user._id);
    res.status(200).json({ success: true, count: history.length, data: history });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getTemplates,
  createWorkflow,
  getWorkflows,
  getWorkflowById,
  updateWorkflow,
  deleteWorkflow,
  executeWorkflow,
  getWorkflowHistory,
};
