const { param, body, validationResult } = require('express-validator');

const handleValidation = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: errors.array()[0].msg,
      errors: errors.array(),
    });
  }
  next();
};

const validateObjectIdParam = [
  param('id').isMongoId().withMessage('Invalid ID format'),
  handleValidation,
];

const validateApproveStep = [
  param('id').isMongoId().withMessage('Invalid execution ID format'),
  body('approvalToken')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('approvalToken is required'),
  body('stepNumber')
    .isInt({ min: 1 })
    .withMessage('stepNumber must be a positive integer'),
  body('toolName')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('toolName is required'),
  body('toolInput')
    .isObject()
    .withMessage('toolInput must be a JSON object'),
  handleValidation,
];

const validateRejectStep = [
  param('id').isMongoId().withMessage('Invalid execution ID format'),
  body('stepNumber')
    .optional()
    .isInt({ min: 1 })
    .withMessage('stepNumber must be a positive integer'),
  body('reason')
    .optional()
    .isString()
    .trim()
    .isLength({ max: 500 })
    .withMessage('reason must be at most 500 characters'),
  handleValidation,
];

module.exports = {
  validateObjectIdParam,
  validateApproveStep,
  validateRejectStep,
};
