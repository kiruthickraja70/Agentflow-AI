const analyticsService = require('../services/analyticsService');

const getAnalytics = async (req, res, next) => {
  try {
    const data = await analyticsService.getUserAnalytics(req.user._id);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

module.exports = { getAnalytics };
