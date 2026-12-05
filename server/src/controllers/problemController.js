const problemService = require('../services/problemService');

const createProblem = async (req, res, next) => {
  try {
    const problem = await problemService.createProblem({
      userId: req.user._id,
      title: req.body.title,
      description: req.body.description,
      category: req.body.category,
      priority: req.body.priority,
      attachments: req.body.attachments || [],
    });

    res.status(201).json({
      success: true,
      data: problem,
      message: 'Problem submitted successfully',
    });
  } catch (error) {
    next(error);
  }
};

const getProblems = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.category) filter.category = req.query.category;
    if (req.query.status) filter.status = req.query.status;

    const problems = await problemService.getUserProblems(req.user._id, filter);
    res.status(200).json({
      success: true,
      count: problems.length,
      data: problems,
    });
  } catch (error) {
    next(error);
  }
};

const getProblemById = async (req, res, next) => {
  try {
    const problem = await problemService.getProblemById(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: problem,
    });
  } catch (error) {
    next(error);
  }
};

const analyzeProblem = async (req, res, next) => {
  try {
    const result = await problemService.analyzeProblem(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: result,
      message: 'Problem analyzed by Understanding Agent',
    });
  } catch (error) {
    next(error);
  }
};

const planProblem = async (req, res, next) => {
  try {
    const result = await problemService.generatePlan(req.params.id, req.user._id, {
      clarificationAnswers: req.body.clarificationAnswers || {},
    });

    res.status(200).json({
      success: true,
      data: result,
      message: 'Execution plan formulated by Planner Agent',
    });
  } catch (error) {
    next(error);
  }
};

const approvePlan = async (req, res, next) => {
  try {
    const result = await problemService.approvePlan(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: result,
      message: 'Execution plan approved successfully',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createProblem,
  getProblems,
  getProblemById,
  analyzeProblem,
  planProblem,
  approvePlan,
};
