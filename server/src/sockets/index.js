const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Execution = require('../models/Execution');

const initSockets = (io) => {
  // Authenticate every Socket.IO connection via JWT
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization || '').replace('Bearer ', '').trim();

      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback_secret');
      const user = await User.findById(decoded.id).select('-password');
      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Authentication error: Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    // Join private owner-only room for secure one-time approval notifications
    socket.join(`user_${socket.user._id}`);

    // Authorize execution room subscription against MongoDB ownership
    socket.on('join_execution', async (executionId) => {
      try {
        const exec = await Execution.findOne({
          _id: executionId,
          userId: socket.user._id,
        }).select('_id');

        if (!exec) {
          socket.emit('execution_error', {
            error: 'Unauthorized: You do not own this execution or it does not exist.',
          });
          return;
        }

        socket.join(`execution_${executionId}`);
        socket.emit('joined_execution', { executionId });
      } catch (err) {
        socket.emit('execution_error', {
          error: 'Failed to join execution room: Invalid execution ID.',
        });
      }
    });

    socket.on('leave_execution', (executionId) => {
      socket.leave(`execution_${executionId}`);
    });
  });
};

module.exports = initSockets;
