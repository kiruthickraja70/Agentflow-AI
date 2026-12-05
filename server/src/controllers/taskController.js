const taskService = require('../services/taskService');

const createTask = async (req, res, next) => {
  try {
    if (!req.body?.title || !String(req.body.title).trim()) {
      return res.status(400).json({ success: false, message: 'Task title is required' });
    }
    const task = await taskService.createTask(
      { userId: req.user._id, actorName: req.user.name, data: req.body },
      req.app.get('io')
    );
    res.status(201).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

const getTasks = async (req, res, next) => {
  try {
    const tasks = await taskService.getTasks(req.user._id, req.query);
    res.status(200).json({ success: true, count: tasks.length, data: tasks });
  } catch (error) {
    next(error);
  }
};

const getTaskById = async (req, res, next) => {
  try {
    const task = await taskService.getTaskById(req.params.id, req.user._id);
    res.status(200).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

const updateTask = async (req, res, next) => {
  try {
    const task = await taskService.updateTask(
      req.params.id,
      req.user._id,
      req.user.name,
      req.body,
      req.app.get('io')
    );
    res.status(200).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

const addComment = async (req, res, next) => {
  try {
    const task = await taskService.addComment(
      req.params.id,
      req.user._id,
      req.user.name,
      req.body?.text,
      req.app.get('io')
    );
    res.status(201).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

const deleteTask = async (req, res, next) => {
  try {
    const result = await taskService.deleteTask(req.params.id, req.user._id, req.app.get('io'));
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const executeTask = async (req, res, next) => {
  try {
    const result = await taskService.executeTask(
      req.params.id,
      req.user._id,
      req.user.name,
      req.app.get('io')
    );
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createTask,
  getTasks,
  getTaskById,
  updateTask,
  addComment,
  deleteTask,
  executeTask,
};
