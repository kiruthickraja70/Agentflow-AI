const { body, validationResult } = require('express-validator');

const validateCreateProblem = [
  body('title').trim().notEmpty().withMessage('Problem title is required'),
  body('description')
    .trim()
    .notEmpty()
    .isLength({ min: 10 })
    .withMessage('Problem description must be at least 10 characters long'),
  body('category')
    .optional()
    .isIn(['general', 'it_support', 'email_task', 'document_intelligence', 'business_ops', 'career'])
    .withMessage('Invalid category'),
  body('priority')
    .optional()
    .isIn(['low', 'medium', 'high', 'urgent'])
    .withMessage('Invalid priority level'),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: errors.array()[0].msg,
        errors: errors.array(),
      });
    }
    next();
  },
];

module.exports = { validateCreateProblem };
